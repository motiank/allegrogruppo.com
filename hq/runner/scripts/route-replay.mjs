#!/usr/bin/env node
// Replays the stored questions (joya_ai_requests, READ ONLY) through the pure team router (lib/teamRouter.js) and
// compares the member it picks with the calcs that really ran (their groups, lib/calcGroups.js): how many questions the
// rules decide alone, how often the member owns the calcs that ran, and the questions the rules cannot decide (these
// go to the Haiku router in production). Run in hq/: node runner/scripts/route-replay.mjs [--days=60] [--show=30]
import '../../lib/env.js';
import { executeSql, endPool } from '../../lib/dbpool.js';
import { routeByRules } from '../../lib/teamRouter.js';
import { groupOf } from '../../lib/calcGroups.js';
import { ROLES } from '../team/roster.js';

const arg = (k, d) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split('=')[1] ?? d;
const AREA = { 1: 'STOCK', 2: 'MANPOWER', 3: 'PERFORMANCE', 4: 'BANK', 5: 'ACCOUNTING', 6: 'PAYMENTS', 7: 'LEGAL', 8: 'GM' };
const parse = (v) => (v == null ? null : typeof v === 'object' ? v : JSON.parse(v));

const [rows] = await executeSql(`SELECT id, username, context_kind, context_id, question, meta_json, status FROM joya_ai_requests WHERE created_at >= NOW() - INTERVAL ${Number(arg('days', 90))} DAY AND status='ANSWERED' AND (meta_json IS NULL OR JSON_EXTRACT(meta_json, '$.choice') IS NULL) ORDER BY id`);
const owns = (role, groups) => {
  const g = ROLES[role]?.groups;
  if (!g) return true;
  const set = new Set([...g, 'general']);
  return groups.every((x) => set.has(x));
};
let byRules = 0, agree = 0, decided = 0;
const unresolved = [];
const disagree = [];
const byRole = {};
const byWhy = {};
let lastRole = {};
for (const r of rows) {
  const meta = parse(r.meta_json) || {};
  const chatKey = `${r.username}:${r.context_kind}:${r.context_id}`;
  const area = r.context_kind === 'AREA' ? AREA[r.context_id] : null;
  const route = routeByRules(r.question, { area, attachment: !!meta.attachment, lastRole: lastRole[chatKey] || null });
  const groups = [...new Set((meta.calcs || []).map(groupOf).filter((g) => g !== 'general'))];
  if (!route) {
    unresolved.push(r);
    continue;
  }
  byRules++;
  byRole[route.role] = (byRole[route.role] || 0) + 1;
  byWhy[route.by] = (byWhy[route.by] || 0) + 1;
  lastRole[chatKey] = route.role;
  if (groups.length) {
    decided++;
    if (owns(route.role, groups)) agree++;
    else disagree.push({ r, route, groups });
  }
}
console.log(`questions ${rows.length} · routed by rules ${byRules} (${Math.round((100 * byRules) / rows.length)}%) · unresolved ${unresolved.length}`);
console.log(`agreement with the calcs that ran: ${agree} of ${decided} routed questions with calcs (${decided ? Math.round((100 * agree) / decided) : 0}%)`);
console.log('by member', byRole, 'by', byWhy);
const show = Number(arg('show', 30));
console.log(`\n--- disagreements (${disagree.length}) ---`);
for (const { r, route, groups } of disagree.slice(0, show)) console.log(`#${r.id} [${AREA[r.context_id] || r.context_kind}] → ${route.role}/${route.mode} (${route.by}) but calcs ${groups.join(',')}: ${String(r.question).replace(/\s+/g, ' ').slice(0, 100)}`);
console.log(`\n--- unresolved (${unresolved.length}) ---`);
for (const r of unresolved.slice(0, show)) console.log(`#${r.id} [${AREA[r.context_id] || r.context_kind}] calcs ${[...new Set(((parse(r.meta_json) || {}).calcs || []).map(groupOf))].join(',')}: ${String(r.question).replace(/\s+/g, ' ').slice(0, 100)}`);
await endPool();
