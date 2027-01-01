#!/usr/bin/env node
/**
 * Joya HQ AI runner — `npm run runner` in hq/ (a service next to Joya HQ on the server, see README.md).
 *
 * Polls the Joya Headquarter service (hq/) for questions and change requests written in the Joya Headquarter
 * app, plans which calculations to run (claude -p, subscription login, no API key),
 * lets the SERVICE compute the numbers with the asking user's access, writes the answer
 * from those results, flags any number it cannot find in them, and posts it back.
 * It never writes to the database and never applies a change: proposals wait for the
 * user's Apply in the app.
 *
 * Env (names only):
 *   JOYA_HQ_URL        joya-hq API base (default http://<JOYA_HQ_HOST>:<JOYA_HQ_PORT>/api = http://127.0.0.1:4300/api)
 *   JOYA_API_KEY       machine key (X-Joya-Key); with none, joya-hq accepts loopback only
 *   JOYA_MODEL         sonnet — the data work (the members' planners) and the explanation step
 *   JOYA_CEO_MODEL     fable — the CEO's triage and merge (the latest Fable, owner 2026-12-26; was sonnet)
 *   JOYA_WRITER_MODEL  fable — the Writer's answer (owner 2026-12-26; was JOYA_MODEL)
 *   JOYA_ROUTER_MODEL  haiku — the member router, only when the pure rules (lib/teamRouter.js) give nothing
 *   JOYA_ADVICE_MODEL  opus — the expert's opinion step for an assessment; JOYA_EXPLAIN_MODEL (sonnet) for an explanation
 *   JOYA_DRAFT_MODEL   opus — the legal writer's document (the best model, owner 2026-12-05); thinking on
 *   JOYA_ADVICE_PER_USER_PER_DAY  40 — more opinions than this in a day run on the explain model
 *   JOYA_POLL_MS       3000
 *   JOYA_CONCURRENCY   2
 *   JOYA_STATE_DIR     working dir for the model calls (hq/runner/state)
 *   JOYA_LIVE_SESSIONS     6 — live chat sessions at most (session.js; 0 = every call one-time)
 *   JOYA_SESSION_IDLE_MIN  30 — a session with no question for this long closes
 *   JOYA_SESSION_MAX_TOKENS 150000 — a longer conversation starts again from the history
 */
import '../lib/env.js';
import path from 'path';
import { fileURLToPath } from 'url';
import { TriageModel } from './model.js';
import { INSTRUCTIONS_VERSION } from './hq-analyst.js';
import { handle } from './runner.js';
import { LiveModel, ChatSessions, SESSION_DEFAULTS } from './session.js';
import { ROLES, promptsFor } from './team/roster.js';
import { advisorSystemPrompt } from './team/advisor.js';
import { drafterSystemPrompt, DRAFT_TIMEOUT_MS } from './team/drafter.js';
import { ceoSystemPrompt } from './team/ceo.js';
import { writerPromptFor } from './team/writer.js';
import { MEMBER_IDS, memberAllowed } from '../lib/teamMap.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const env = process.env;
const cfg = {
  // The same host and port joya-hq listens on (server.js): 'localhost' may resolve to ::1, where it does not listen.
  hubUrl: (env.JOYA_HQ_URL ?? `http://${env.JOYA_HQ_HOST || '127.0.0.1'}:${env.JOYA_HQ_PORT || env.PORT || 4300}/api`).replace(/\/$/, ''),
  apiKey: env.JOYA_API_KEY || null,
  model: env.JOYA_MODEL ?? 'sonnet',
  // the CEO and the Writer run on the latest Fable (owner 2026-12-26): the CLI alias 'fable' = the newest Fable model
  ceoModel: env.JOYA_CEO_MODEL ?? 'fable',
  writerModel: env.JOYA_WRITER_MODEL ?? 'fable',
  // the fast path for the recurring reports (owner 2027-01-01): no CEO triage, the Writer on the faster model; JOYA_FAST_PATH=0 turns it off
  fastWriterModel: env.JOYA_FAST_WRITER_MODEL ?? env.JOYA_MODEL ?? 'sonnet',
  fastPath: env.JOYA_FAST_PATH !== '0',
  adviceModel: env.JOYA_ADVICE_MODEL ?? 'opus',
  draftModel: env.JOYA_DRAFT_MODEL ?? env.JOYA_ADVICE_MODEL ?? 'opus',
  explainModel: env.JOYA_EXPLAIN_MODEL ?? env.JOYA_MODEL ?? 'sonnet',
  advicePerUserPerDay: Number(env.JOYA_ADVICE_PER_USER_PER_DAY ?? 40),
  pollMs: Number(env.JOYA_POLL_MS ?? 3000),
  concurrency: Number(env.JOYA_CONCURRENCY ?? 2),
  stateDir: env.JOYA_STATE_DIR ?? path.join(here, 'state'),
  liveSessions: Number(env.JOYA_LIVE_SESSIONS ?? SESSION_DEFAULTS.maxSessions),
  idleMs: Number(env.JOYA_SESSION_IDLE_MIN ?? 30) * 60_000,
  maxTokens: Number(env.JOYA_SESSION_MAX_TOKENS ?? SESSION_DEFAULTS.maxTokens),
};
const ts = () => new Date().toISOString();
const log = { info: (m) => console.log(`${ts()} ${m}`), error: (m) => console.error(`${ts()} ERROR ${m}`) };

async function req(method, p, body) {
  const res = await fetch(cfg.hubUrl + p, {
    method,
    headers: { 'content-type': 'application/json', ...(cfg.apiKey ? { 'x-joya-key': cfg.apiKey } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${method} ${p} → ${res.status} ${data?.error ?? ''}`);
  return data;
}
const hub = { get: (p) => req('GET', p), post: (p, b) => req('POST', p, b) };

// Separate empty working dirs: the repo's files must never become part of the context.
// The AI team (runner/team, owner 2026-12-03): every member has its own planner and writer (its own prompts, the data
// model), the CEO assembles the team (one model per set of members the user may ask), the advisors write the experts' opinions, the
// Writer (one model per set of members whose data it writes) composes the answer (the CEO flow, owner 2026-12-05).
const members = new Map();
const models = (role) => {
  const id = ROLES[role] ? role : 'gm';
  if (!members.has(id)) {
    const p = promptsFor(id);
    members.set(id, { planner: new TriageModel({ model: cfg.model, workDir: path.join(cfg.stateDir, `plan-${id}`), systemPrompt: p.plan, timeoutMs: 120_000 }), version: p.version });
  }
  return members.get(id);
};
const ceos = new Map();
const ceo = (access) => {
  const sig = MEMBER_IDS.filter((m) => memberAllowed(m, access)).join('+') + (access.superAdmin ? '+super' : '');
  if (!ceos.has(sig)) ceos.set(sig, new TriageModel({ model: cfg.ceoModel, workDir: path.join(cfg.stateDir, `ceo-${sig}`), systemPrompt: ceoSystemPrompt(access), timeoutMs: 60_000 }));
  return ceos.get(sig);
};
// the Writer: after 150 s the chat is told it is still writing (progress, owner 2026-12-26); after 7 minutes it is stopped and the
// answer says what was done and what was left
const WRITER_HARD_MS = 7 * 60_000;
const writers = new Map();
const writerFor = (list, { fast = false } = {}) => {
  const w = writerPromptFor(list);
  const key = fast ? `fast:${w.key}` : w.key;
  if (!writers.has(key)) {
    const m = new TriageModel({ model: fast ? cfg.fastWriterModel : cfg.writerModel, workDir: path.join(cfg.stateDir, `write-${fast ? 'fast-' : ''}${w.key.replace(/,/g, '+')}`), systemPrompt: w.prompt, timeoutMs: 150_000, hardTimeoutMs: WRITER_HARD_MS });
    m.version = w.version;
    writers.set(key, m);
  }
  return writers.get(key);
};
const advisors = new Map();
const advisor = (depth, role, speciality) => {
  const key = `${depth}:${role}:${speciality || '-'}`;
  if (!advisors.has(key)) {
    // an assessment thinks on the advice model (the CLI's default thinking); an explanation runs on the cheaper model
    advisors.set(key, new TriageModel({ model: depth === 'assess' ? cfg.adviceModel : cfg.explainModel, workDir: path.join(cfg.stateDir, `advice-${role}${speciality ? `-${speciality}` : ''}`), systemPrompt: advisorSystemPrompt(role, speciality), timeoutMs: 180_000, hardTimeoutMs: 360_000, thinkingTokens: depth === 'assess' ? null : 0 }));
  }
  return advisors.get(key);
};
// the daily cap of opinions per user (the user is the first part of the chat key); past it the explain model answers
const adviceCount = new Map();
const adviceAllowed = (ctx) => {
  const user = String(ctx.chat?.key || '').split(':')[0] || '-';
  const day = new Date().toISOString().slice(0, 10);
  const k = `${user}:${day}`;
  const n = (adviceCount.get(k) || 0) + 1;
  adviceCount.set(k, n);
  if (adviceCount.size > 500) for (const key of adviceCount.keys()) if (!key.endsWith(day)) adviceCount.delete(key);
  return n <= cfg.advicePerUserPerDay;
};
// the legal writer's document step (2026-12-05): the draft model with its thinking, one model for the first draft and the dialogue turns
let drafterModel = null;
const drafter = () => (drafterModel ??= new TriageModel({ model: cfg.draftModel, workDir: path.join(cfg.stateDir, 'draft-drafter'), systemPrompt: drafterSystemPrompt(), timeoutMs: DRAFT_TIMEOUT_MS, thinkingTokens: null }));
const team = { models, ceo, writerFor, advisor, adviceAllowed, drafter, log, fastPath: cfg.fastPath };
const { planner } = models('gm');
const writer = writerFor(['gm']);
// the live chat sessions: a claude process (the member's planner) per chat AND team member that stays alive between its questions
const sessions = cfg.liveSessions > 0
  ? new ChatSessions({
      maxSessions: cfg.liveSessions,
      idleMs: cfg.idleMs,
      maxTokens: cfg.maxTokens,
      log,
      withWriter: false,
      makeModel: (kind, role) => {
        const p = promptsFor(ROLES[role] ? role : 'gm');
        return new LiveModel({ model: cfg.model, workDir: path.join(cfg.stateDir, `live-${kind}-${p.role}`), systemPrompt: kind === 'plan' ? p.plan : p.write, timeoutMs: 120_000 });
      },
    })
  : null;

const running = new Set();
// the runner's health for the chat (owner 2026-12-31, after "OAuth session expired" was shown raw to a bookkeeper twice and nobody was
// told): a ping every 30 s; a model failure that says the claude login died is reported at once (the chat shows a banner with the fix
// for the admin), and the next good answer clears it
const AUTH_ERROR = /authenticat|oauth|not logged in|login|invalid api key|401/i;
let authFailed = false;
const health = (body) => hub.post('/joya/ai/runner/health', body).catch((e) => log.error(`health: ${e.message}`));
async function tick() {
  try {
    const { ids } = await hub.get('/joya/ai/runner/pending');
    for (const id of ids) {
      if (running.has(id) || running.size >= cfg.concurrency) continue;
      running.add(id);
      handle({ id, hub, planner, writer, sessions, log, instructionsVersion: INSTRUCTIONS_VERSION, team })
        .then((out) => {
          if (out?.failed && AUTH_ERROR.test(String(out.error || ''))) {
            authFailed = true;
            return health({ ok: false, reason: String(out.error).slice(0, 300) });
          }
          if (out?.answered && authFailed) {
            authFailed = false;
            return health({ ok: true });
          }
          return null;
        })
        .catch(() => {})
        .finally(() => running.delete(id));
    }
  } catch (e) {
    log.error(`poll: ${e.message}`);
  }
}

log.info(`Joya HQ runner: service ${cfg.hubUrl}, model ${cfg.model} (CEO ${cfg.ceoModel}, opinions ${cfg.adviceModel} / ${cfg.explainModel}, legal drafts ${cfg.draftModel}, writer ${cfg.writerModel} ${writer.version}, fast path ${cfg.fastPath ? `on (writer ${cfg.fastWriterModel})` : 'off'}), team ${Object.keys(ROLES).join(', ')}, GM ${INSTRUCTIONS_VERSION}, poll ${cfg.pollMs} ms, live sessions ${cfg.liveSessions}${cfg.apiKey ? '' : ' (no JOYA_API_KEY: loopback only)'}`);
tick();
setInterval(tick, cfg.pollMs);
health({ ok: true });
setInterval(() => health({ ok: true, ping: true }), 30_000);
// free the memory of the idle sessions even when no question comes
if (sessions) setInterval(() => sessions.sweep(), 60_000);
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => (sessions?.closeAll(), process.exit(0)));
