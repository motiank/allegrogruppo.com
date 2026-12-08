import express from 'express';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

// The site's forms (contact a branch, plan an event, apply for a job) post here.
// Every lead is appended to joya.co.il/data/leads.jsonl (not in git) and, when
// JOYA_SITE_LEADS_WEBHOOK_URL is set, forwarded as JSON to that address
// (the same Make.com pattern the events service uses).
const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = join(__dirname, '..', 'data');
const FILE = join(DATA_DIR, 'leads.jsonl');
const KINDS = new Set(['contact', 'event', 'job', 'delivery']);
const MAX = { name: 120, phone: 40, email: 160, message: 2000, branch: 80, position: 80, guests: 10, date: 20 };

const HOUR = 60 * 60 * 1000;
const recent = new Map(); // ip -> timestamps (a small guard against form spam)
let sweepAt = 0;
const allowed = (ip) => {
  const now = Date.now();
  if (now > sweepAt) { // forget addresses that were quiet for an hour, so the map cannot grow forever
    for (const [k, v] of recent) if (!v.some((t) => now - t < HOUR)) recent.delete(k);
    sweepAt = now + 10 * 60 * 1000;
  }
  const list = (recent.get(ip) || []).filter((t) => now - t < HOUR);
  list.push(now);
  recent.set(ip, list);
  return list.length <= 12;
};

const clean = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max) : '');

export function leadsRouter() {
  const r = express.Router();
  r.post('/lead', async (req, res) => {
    const b = req.body || {};
    if (b.extra_field) { // honeypot field: bots fill it, people do not (logged, so a lost real lead can be traced)
      console.log(`[joya-site] lead dropped by honeypot: ${String(b.kind)} ${clean(b.page, 200)}`);
      return res.json({ ok: true });
    }
    if (!KINDS.has(b.kind)) return res.status(400).json({ ok: false, error: 'bad kind' });
    if (!allowed(req.ip)) return res.status(429).json({ ok: false, error: 'too many' });
    const lead = {
      at: new Date().toISOString(),
      kind: b.kind,
      name: clean(b.name, MAX.name),
      phone: clean(b.phone, MAX.phone),
      email: clean(b.email, MAX.email),
      branch: clean(b.branch, MAX.branch),
      position: clean(b.position, MAX.position),
      guests: clean(b.guests, MAX.guests),
      date: clean(b.date, MAX.date),
      message: clean(b.message, MAX.message),
      consent: b.consent === true || b.consent === 'on' || b.consent === 'true',
      page: clean(b.page, 200),
      ip: req.ip,
    };
    if (!lead.name || !lead.phone) return res.status(400).json({ ok: false, error: 'name and phone are required' });
    if (!lead.consent) return res.status(400).json({ ok: false, error: 'consent is required' });
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.appendFileSync(FILE, JSON.stringify(lead) + '\n');
    } catch (e) {
      console.error('[joya-site] lead not saved', e);
      return res.status(500).json({ ok: false });
    }
    // The webhook needs the address AND the switch, like the events service, so a
    // configured-but-untested address cannot fire from another environment.
    const hook = process.env.JOYA_SITE_LEADS_WEBHOOK_URL;
    if (hook && process.env.JOYA_SITE_LEADS_WEBHOOK_ENABLED === 'true') {
      const { ip, ...toSend } = lead;
      fetch(hook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(toSend) })
        .catch((e) => console.error('[joya-site] lead webhook failed', e.message));
    }
    console.log(`[joya-site] lead ${lead.kind} ${lead.branch || ''}`);
    res.json({ ok: true });
  });
  return r;
}
