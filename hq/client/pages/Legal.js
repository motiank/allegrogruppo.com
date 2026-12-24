// /legal/manage — Legal management (ניהול משפטי, chain admin; owner 2026-11-18, moved under Tools 2026-12-04: "legal is a
// section with the regular chat only; the legal under tools turns into legal management"): the owners' court cases from
// the legal archive in Drive (admin Legal API → /api/joya/legal/*). Two tabs: the case list (search by a name in Hebrew or
// Latin letters, a case number or words; open / closed; whose archive) and the TIMETABLE (לוח זמנים, owner 2026-12-13: "a
// time table of the discussions and tasks … tasks are generated from decisions") — the hearings (the court's own list merged
// with the dates the decisions set) and the tasks (deadlines, follow-up dates) by day, a task marked done in Joya.
// /legal/:number — one case: the story, the verdict, the last decision, its timetable and every paper, each opened in the
// browser or downloaded. The chat of the area is /legal (pages/Area.js). Joya keeps only the tasks' done marks.
import React, { useEffect, useMemo, useState } from 'react';
import { createUseStyles, useTheme } from 'react-jss';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, qs } from '../api.js';
import { useT, Term } from '../i18n/index.js';
import { Page, Card, Badge, Input, Select, Tabs, Btn, Loading, Empty, ErrorBox, useLoad, fmtDay, addDays } from '../ui.js';

const useStyles = createUseStyles((theme) => ({
  bar: { display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center', margin: '0.6rem 0' },
  search: { flex: 1, minWidth: 180 },
  count: { fontSize: '0.76rem', color: theme.textSecondary, margin: '0 0 0.5rem' },
  caseName: { fontWeight: 650, overflowWrap: 'anywhere', lineHeight: 1.35 },
  meta: { display: 'flex', gap: '0.4rem', flexWrap: 'wrap', alignItems: 'center', fontSize: '0.76rem', color: theme.textSecondary, margin: '0.25rem 0' },
  summary: { fontSize: '0.86rem', lineHeight: 1.55, margin: '0.3rem 0 0', overflowWrap: 'anywhere' },
  story: { fontSize: '0.9rem', lineHeight: 1.7, margin: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' },
  label: { fontSize: '0.72rem', color: theme.textSecondary, marginTop: '0.6rem' },
  fact: { fontSize: '0.86rem', lineHeight: 1.55, overflowWrap: 'anywhere' },
  paper: { padding: '0.5rem 0', borderTop: `1px solid ${theme.border}` },
  att: { paddingInlineStart: '1rem', borderInlineStart: `2px solid ${theme.border}`, marginInlineStart: '0.3rem' },
  paperHead: { display: 'flex', gap: '0.5rem', alignItems: 'baseline', flexWrap: 'wrap' },
  paperType: { fontWeight: 600, overflowWrap: 'anywhere' },
  paperSub: { fontSize: '0.76rem', color: theme.textSecondary, overflowWrap: 'anywhere' },
  desc: { fontSize: '0.84rem', lineHeight: 1.6, margin: '0.3rem 0 0', overflowWrap: 'anywhere' },
  links: { display: 'flex', gap: '0.4rem', flexWrap: 'wrap', marginTop: '0.35rem' },
  link: { fontSize: '0.78rem', color: theme.primary, border: `1px solid ${theme.border}`, borderRadius: 6, padding: '0.2rem 0.55rem', textDecoration: 'none', background: 'none', cursor: 'pointer', fontFamily: 'inherit' },
  hearing: { display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'baseline', padding: '0.45rem 0', borderTop: `1px solid ${theme.border}`, cursor: 'pointer' },
  when: { fontWeight: 650, whiteSpace: 'nowrap' },
  // the timetable (owner 2026-12-13): a heading per day, a row per hearing or task
  dayHead: { fontWeight: 700, margin: '0.9rem 0 0.2rem', paddingBottom: '0.2rem', borderBottom: `2px solid ${theme.border}`, display: 'flex', gap: '0.5rem', alignItems: 'baseline', flexWrap: 'wrap' },
  dayPast: { color: theme.textSecondary },
  item: { display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'baseline', padding: '0.4rem 0', borderTop: `1px solid ${theme.border}` },
  itemDone: { opacity: 0.55 },
  itemBody: { flex: 1, minWidth: 220 },
  itemLine: { display: 'flex', gap: '0.45rem', flexWrap: 'wrap', alignItems: 'baseline' },
  itemLink: { cursor: 'pointer', color: theme.primary, textDecoration: 'none' },
  quote: { fontSize: '0.78rem', color: theme.textSecondary, lineHeight: 1.5, margin: '0.15rem 0 0', overflowWrap: 'anywhere' },
  check: { fontSize: '0.8rem', color: '#d29922', lineHeight: 1.5, margin: '0.2rem 0 0', overflowWrap: 'anywhere' },
  tick: { width: 18, height: 18, marginTop: 3, cursor: 'pointer', accentColor: theme.primary },
  overdue: { color: '#f2a3a8', fontWeight: 650 },
  more: { display: 'flex', justifyContent: 'center', margin: '0.8rem 0' },
  hint: { fontSize: '0.74rem', color: theme.textSecondary, lineHeight: 1.5, margin: '0.6rem 0 0' },
}));

const PAGE = 30;
const statusTone = (s) => (s === 'פתוח' ? 'warn' : 'muted');
const fileUrl = (id, download) => `/api/joya/legal/files/${encodeURIComponent(id)}${download ? '?download=1' : ''}`;

function PaperLinks({ id, classes: c, t }) {
  if (!id) return null;
  return (
    <div className={c.links}>
      <a className={c.link} href={fileUrl(id)} target="_blank" rel="noopener noreferrer">
        {t('joya.legal.open')}
      </a>
      <a className={c.link} href={fileUrl(id, true)} download>
        {t('joya.legal.download')}
      </a>
    </div>
  );
}

function CaseCard({ x, classes: c, t, onOpen }) {
  return (
    <Card onClick={() => onOpen(x.number)}>
      <div className={c.caseName} dir="auto">
        {x.name}
      </div>
      <div className={c.meta}>
        <Term>{x.number}</Term>
        <Badge tone={statusTone(x.status)}>{x.status}</Badge>
        <span dir="auto">{x.court}</span>
        {x.documents ? <span>{t('joya.legal.papers', { n: x.documents })}</span> : null}
        {!x.downloaded ? <Badge tone="muted">{t('joya.legal.notDownloaded')}</Badge> : null}
        {x.nextHearing ? (
          <Badge tone="info">
            {t('joya.legal.nextHearing')} <Term>{fmtDay(x.nextHearing.date)}</Term>
          </Badge>
        ) : null}
      </div>
      {x.summary ? (
        <p className={c.summary} dir="auto">
          {x.summary}
        </p>
      ) : x.note ? (
        <p className={c.summary} dir="auto">
          {x.note}
        </p>
      ) : null}
    </Card>
  );
}

function CaseList({ classes: c, t }) {
  const navigate = useNavigate();
  const [typed, setTyped] = useState('');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('all');
  const [person, setPerson] = useState('all');
  const [shown, setShown] = useState(PAGE);
  useEffect(() => {
    const id = setTimeout(() => setQ(typed.trim()), 350); // ask the server only when the typing stops
    return () => clearTimeout(id);
  }, [typed]);
  useEffect(() => setShown(PAGE), [q, status, person]);
  const people = useLoad(() => api('/legal/people'), []);
  const { data, error, loading } = useLoad(() => api(`/legal/cases${qs({ q: q || null, status: status === 'all' ? null : status, person: person === 'all' ? null : person })}`), [q, status, person]);
  const rows = data?.cases || [];
  return (
    <div>
      <div className={c.bar}>
        <div className={c.search}>
          <Input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={t('joya.legal.search')} aria-label={t('joya.legal.search')} dir="auto" />
        </div>
        <Select value={status} onChange={(e) => setStatus(e.target.value)} aria-label={t('joya.legal.status')}>
          <option value="all">{t('joya.legal.status.all')}</option>
          <option value="open">{t('joya.legal.status.open')}</option>
          <option value="closed">{t('joya.legal.status.closed')}</option>
        </Select>
        {(people.data?.people || []).length > 1 ? (
          <Select value={person} onChange={(e) => setPerson(e.target.value)} aria-label={t('joya.legal.person')}>
            <option value="all">{t('joya.legal.person.all')}</option>
            {people.data.people.map((p) => (
              <option key={p.person} value={p.person}>
                {t(`joya.legal.person.${p.person}`)} ({p.cases})
              </option>
            ))}
          </Select>
        ) : null}
      </div>
      <ErrorBox error={error} />
      {loading && !data ? <Loading /> : null}
      {data ? <p className={c.count}>{t('joya.legal.count', { n: data.total })}</p> : null}
      {data && !rows.length ? <Empty>{t('joya.legal.none')}</Empty> : null}
      {rows.slice(0, shown).map((x) => (
        <CaseCard key={x.number} x={x} classes={c} t={t} onOpen={(n) => navigate(`/legal/${encodeURIComponent(n)}`)} />
      ))}
      {rows.length > shown ? (
        <div className={c.more}>
          <Btn onClick={() => setShown((n) => n + PAGE)}>{t('joya.legal.more', { n: rows.length - shown })}</Btn>
        </div>
      ) : null}
    </div>
  );
}

const TODAY = () => new Date().toISOString().slice(0, 10);
const WINDOWS = ['month', 'quarter', 'all'];
const windowTo = (w, day) => (w === 'month' ? addDays(day, 31) : w === 'quarter' ? addDays(day, 92) : null);
const dayKey = (x) => x.date;
const weekday = (ymd) => new Date(String(ymd).slice(0, 10) + 'T12:00:00Z').toLocaleDateString(undefined, { weekday: 'long', timeZone: 'UTC' });

/** One hearing of the timetable: hour, the case, kind, judge, hall, where the date comes from, the check when the papers and the court disagree. */
function HearingItem({ h, classes: c, t, onOpen }) {
  const off = /בוטל|בטל|נדחה/.test(h.status || '');
  const src = h.sourceOfDate === 'court' ? t('joya.legal.cal.src.court') : h.sourceOfDate === 'paper' ? t('joya.legal.cal.src.paper') : t('joya.legal.hearings.fromDecision');
  return (
    <div className={`${c.item} ${off ? c.itemDone : ''}`}>
      <Badge tone={off ? 'muted' : 'info'}>{t('joya.legal.cal.hearing')}</Badge>
      <div className={c.itemBody}>
        <div className={c.itemLine}>
          {h.time ? <span className={c.when}><Term>{h.time}</Term></span> : null}
          <span className={`${c.paperType} ${c.itemLink}`} dir="auto" onClick={() => onOpen(h.case)}>
            {h.name}
          </span>
          <span className={c.paperSub} dir="auto">
            {[h.type, h.status, h.judge, h.hall].filter(Boolean).join(' · ')}
            {h.movedTo ? ` · ${t('joya.legal.cal.movedTo', { d: fmtDay(h.movedTo) })}` : ''}
          </span>
          {h.link ? <a className={c.itemLink} href={h.link} target="_blank" rel="noopener noreferrer">{t('joya.legal.cal.zoom')}</a> : null}
        </div>
        <div className={c.paperSub} dir="auto">
          <Term>{h.case}</Term>
          {h.alsoCases?.length ? ` ${t('joya.legal.cal.alsoCases', { n: h.alsoCases.length })}` : ''} · {h.court} · {src}
          {h.papers?.length ? ` · ${t('joya.legal.cal.byPaper', { type: h.papers[h.papers.length - 1].type, d: fmtDay(h.papers[h.papers.length - 1].date) })}` : ''}
          {h.papers?.[h.papers.length - 1]?.links ? (
            <>
              {' · '}
              <a className={c.itemLink} href={h.papers[h.papers.length - 1].links.open} target="_blank" rel="noopener noreferrer">
                {t('joya.legal.cal.paper')}
              </a>
            </>
          ) : null}
        </div>
        {h.text ? <p className={c.quote} dir="auto">{h.text}</p> : null}
        {h.papers?.[h.papers.length - 1]?.quote ? <p className={c.quote} dir="auto">„{h.papers[h.papers.length - 1].quote}”</p> : null}
        {h.check ? <p className={c.check} dir="auto">⚠ {t('joya.legal.cal.check')}: {h.check}</p> : null}
      </div>
    </div>
  );
}

/** One task: the tick box (done / open), what, who, the case, the paper it comes from with its sentence. */
function TaskItem({ x, classes: c, t, onOpen, onState, today }) {
  const done = x.status !== 'open';
  const late = !done && x.date < today;
  return (
    <div className={`${c.item} ${done ? c.itemDone : ''}`}>
      <input type="checkbox" className={c.tick} checked={done} onChange={(e) => onState(x, e.target.checked ? 'done' : 'open')} aria-label={t('joya.legal.cal.markDone')} title={x.stateBy ? t('joya.legal.cal.doneBy', { by: x.stateBy }) : t('joya.legal.cal.markDone')} />
      <Badge tone={done ? 'muted' : x.kind === 'deadline' ? 'warn' : 'muted'}>{x.kindHe || t('joya.legal.cal.task')}</Badge>
      <div className={c.itemBody}>
        <div className={c.itemLine}>
          {late ? <span className={c.overdue}>{t('joya.legal.cal.overdue')}</span> : null}
          <span className={c.paperType} dir="auto">
            {x.what}
          </span>
          {x.whoHe ? <Badge tone={x.who === 'us' ? 'warn' : 'muted'}>{x.whoHe}</Badge> : null}
          {x.time ? <span className={c.paperSub}><Term>{x.time}</Term></span> : null}
        </div>
        <div className={c.paperSub} dir="auto">
          <span className={c.itemLink} onClick={() => onOpen(x.case)}>
            {x.name}
          </span>{' '}
          · <Term>{x.case}</Term>
          {x.alsoCases?.length ? ` ${t('joya.legal.cal.alsoCases', { n: x.alsoCases.length })}` : ''} · {t('joya.legal.cal.byPaper', { type: x.from.type, d: fmtDay(x.from.date) })}
          {x.from.links ? (
            <>
              {' · '}
              <a className={c.itemLink} href={x.from.links.open} target="_blank" rel="noopener noreferrer">
                {t('joya.legal.cal.paper')}
              </a>
            </>
          ) : null}
          {x.where ? ` · ${x.where}` : ''}
        </div>
        {x.quote ? <p className={c.quote} dir="auto">„{x.quote}”</p> : null}
        {x.note ? <p className={c.quote} dir="auto">{x.note}</p> : null}
      </div>
    </div>
  );
}

/**
 * The timetable: the hearings and the tasks of the coming month / quarter / all, by day (the last weeks' overdue tasks first),
 * for everyone or one person; done tasks and cancelled hearings on request. A task's tick box marks it done in Joya.
 */
function Calendar({ classes: c, t }) {
  const navigate = useNavigate();
  const today = TODAY();
  const [win, setWin] = useState('quarter');
  const [person, setPerson] = useState('all');
  const [kind, setKind] = useState('all');
  const [showDone, setShowDone] = useState(false);
  const [states, setStates] = useState({}); // key → status, after a tick in this visit
  const [err, setErr] = useState(null);
  const people = useLoad(() => api('/legal/people'), []);
  const to = windowTo(win, today);
  const { data, error, loading } = useLoad(
    () => api(`/legal/calendar${qs({ from: addDays(today, -45), to, person: person === 'all' ? null : person, cancelled: showDone ? 1 : null, done: showDone ? 1 : null })}`),
    [win, person, showDone],
  );
  const onOpen = (n) => navigate(`/legal/${encodeURIComponent(n)}`);
  const onState = async (x, status) => {
    setStates((m) => ({ ...m, [x.key]: status }));
    try {
      await api(`/legal/tasks/${encodeURIComponent(x.key)}`, { method: 'POST', body: { status } });
    } catch (e) {
      setStates((m) => ({ ...m, [x.key]: x.status }));
      setErr(e);
    }
  };
  const rows = useMemo(() => {
    if (!data) return [];
    const hs = kind === 'tasks' ? [] : (data.hearings || []).filter((h) => h.date >= today || showDone).map((h) => ({ ...h, _kind: 'hearing' }));
    const ts = kind === 'hearings' ? [] : (data.tasks || []).map((x) => ({ ...x, status: states[x.key] || x.status, _kind: 'task' })).filter((x) => showDone || x.status === 'open');
    return [...hs, ...ts].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a._kind === b._kind ? (a.time || '') < (b.time || '') ? -1 : 1 : a._kind === 'hearing' ? -1 : 1));
  }, [data, kind, showDone, states, today]);
  const days = useMemo(() => {
    const m = new Map();
    for (const r of rows) (m.get(dayKey(r)) || m.set(dayKey(r), []).get(dayKey(r))).push(r);
    return [...m.entries()];
  }, [rows]);
  const nHear = rows.filter((r) => r._kind === 'hearing').length, nTask = rows.length - nHear, nLate = rows.filter((r) => r._kind === 'task' && r.date < today && r.status === 'open').length;
  return (
    <Card title={t('joya.legal.cal.title')}>
      <div className={c.bar}>
        <Tabs tabs={WINDOWS.map((k) => [k, t(`joya.legal.cal.win.${k}`)])} value={win} onChange={setWin} />
        <Select value={kind} onChange={(e) => setKind(e.target.value)} aria-label={t('joya.legal.cal.kind')}>
          <option value="all">{t('joya.legal.cal.kind.all')}</option>
          <option value="hearings">{t('joya.legal.cal.kind.hearings')}</option>
          <option value="tasks">{t('joya.legal.cal.kind.tasks')}</option>
        </Select>
        {(people.data?.people || []).length > 1 ? (
          <Select value={person} onChange={(e) => setPerson(e.target.value)} aria-label={t('joya.legal.person')}>
            <option value="all">{t('joya.legal.person.all')}</option>
            {people.data.people.map((p) => (
              <option key={p.person} value={p.person}>
                {t(`joya.legal.person.${p.person}`)}
              </option>
            ))}
          </Select>
        ) : null}
        <label className={c.paperSub} style={{ display: 'flex', gap: '0.3rem', alignItems: 'center', cursor: 'pointer' }}>
          <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> {t('joya.legal.cal.showDone')}
        </label>
      </div>
      <ErrorBox error={error || err} />
      {loading && !data ? <Loading /> : null}
      {data ? (
        <p className={c.count} dir="auto">
          {t('joya.legal.cal.count', { hearings: nHear, tasks: nTask })}
          {nLate ? ` · ${t('joya.legal.cal.late', { n: nLate })}` : ''}
          {data.checks?.length ? ` · ⚠ ${t('joya.legal.cal.checks', { n: data.checks.length })}` : ''}
          {data.builtAt ? ` · ${t('joya.legal.cal.builtAt', { d: fmtDay(data.builtAt) })}` : ''}
        </p>
      ) : null}
      {data && !rows.length ? <Empty>{t('joya.legal.cal.none')}</Empty> : null}
      {days.map(([day, items]) => (
        <div key={day}>
          <div className={`${c.dayHead} ${day < today ? c.dayPast : ''}`}>
            <Term>{fmtDay(day)}</Term>
            <span className={c.paperSub}>{weekday(day)}</span>
            {day === today ? <Badge tone="ok">{t('joya.legal.cal.today')}</Badge> : null}
          </div>
          {items.map((r, i) => (r._kind === 'hearing' ? <HearingItem key={`h${r.case}${r.date}${i}`} h={r} classes={c} t={t} onOpen={onOpen} /> : <TaskItem key={r.key} x={r} classes={c} t={t} onOpen={onOpen} onState={onState} today={today} />))}
        </div>
      ))}
      <p className={c.hint}>{t('joya.legal.cal.hint')}</p>
    </Card>
  );
}

function KeyPaper({ label, d, classes: c, t }) {
  if (!d) return null;
  return (
    <div>
      <div className={c.label}>
        {label} · <Term>{fmtDay(d.date)}</Term>
      </div>
      {d.result ? (
        <div className={c.fact} dir="auto">
          <strong>{d.result}</strong>
        </div>
      ) : null}
      <p className={c.desc} dir="auto">
        {d.description}
      </p>
      <PaperLinks id={d.file} classes={c} t={t} />
    </div>
  );
}

function Paper({ d, classes: c, t }) {
  const [open, setOpen] = useState(false);
  const long = d.descriptionSource === 'ai' && d.description?.length > 220;
  return (
    <div className={`${c.paper} ${d.kind === 'attachment' ? c.att : ''}`}>
      <div className={c.paperHead}>
        <span className={c.when}>
          <Term>{fmtDay(d.date)}</Term>
        </span>
        <span className={c.paperType} dir="auto">
          {d.type}
        </span>
        {d.key ? <Badge tone="info">{t('joya.legal.keyPaper')}</Badge> : null}
        {d.kind === 'attachment' ? <Badge tone="muted">{t('joya.legal.attachment')}</Badge> : null}
      </div>
      {d.detail || d.by ? (
        <div className={c.paperSub} dir="auto">
          {[d.detail, d.by].filter(Boolean).join(' · ')}
          {d.pages ? ` · ${t('joya.legal.pages', { n: d.pages })}` : ''}
        </div>
      ) : null}
      {d.result ? (
        <div className={c.fact} dir="auto">
          <strong>{d.result}</strong>
        </div>
      ) : null}
      {d.descriptionSource === 'ai' ? (
        <p className={c.desc} dir="auto">
          {long && !open ? `${d.description.slice(0, 220)}… ` : d.description}
          {long ? (
            <button type="button" className={c.link} style={{ border: 0, padding: 0 }} onClick={() => setOpen((v) => !v)}>
              {open ? t('joya.legal.less') : t('joya.legal.readMore')}
            </button>
          ) : null}
        </p>
      ) : null}
      <PaperLinks id={d.driveId} classes={c} t={t} />
    </div>
  );
}

export function LegalCase() {
  const theme = useTheme();
  const c = useStyles(theme);
  const { t } = useT();
  const { number } = useParams();
  const { data, error, loading } = useLoad(() => api(`/legal/cases/${encodeURIComponent(number)}`), [number]);
  const [only, setOnly] = useState('all');
  const [typed, setTyped] = useState('');
  const x = data?.case;
  const docs = useMemo(() => {
    const all = x?.documents || [];
    const w = typed.trim().toLowerCase();
    return all.filter((d) => (only === 'key' ? d.key : only === 'main' ? d.kind !== 'attachment' : true) && (!w || [d.type, d.detail, d.by, d.description].join(' ').toLowerCase().includes(w)));
  }, [x, only, typed]);
  const f = x?.facts;
  return (
    <Page title={x?.name || number} sub={x ? `${x.number} · ${x.court}` : null} back="/legal/manage?tab=cases">
      <ErrorBox error={error} />
      {loading && !data ? <Loading /> : null}
      {x ? (
        <>
          <Card>
            <div className={c.meta}>
              <Badge tone={statusTone(x.status)}>{x.status}</Badge>
              <span dir="auto">{[x.type, x.subject].filter(Boolean).join(' · ')}</span>
              {x.opened ? (
                <span>
                  {t('joya.legal.opened')} <Term>{fmtDay(x.opened)}</Term>
                </span>
              ) : null}
              {x.judges ? <span dir="auto">{x.judges}</span> : null}
            </div>
            {x.parties?.length ? (
              <div className={c.fact} dir="auto">
                {x.parties.map((p) => `${p.role}: ${p.name}`).join(' · ')}
              </div>
            ) : null}
            {x.scope === 'claim_and_verdict' ? <p className={c.hint}>{t('joya.legal.partial')}</p> : null}
            {!x.downloaded ? <p className={c.hint}>{x.note || t('joya.legal.notDownloaded')}</p> : null}
          </Card>
          {x.history || x.summary ? (
            <Card title={t('joya.legal.story')}>
              <p className={c.story} dir="auto">
                {x.history || x.summary}
              </p>
              {x.outcome ? (
                <>
                  <div className={c.label}>{t('joya.legal.outcome')}</div>
                  <div className={c.fact} dir="auto">
                    {x.outcome}
                  </div>
                </>
              ) : null}
              {x.amount ? (
                <>
                  <div className={c.label}>{t('joya.legal.amount')}</div>
                  <div className={c.fact} dir="auto">
                    {x.amount}
                  </div>
                </>
              ) : null}
              <p className={c.hint}>{t('joya.legal.aiNote')}</p>
            </Card>
          ) : null}
          {f && (f.verdict || f.lastDecision || f.hearings?.length || f.tasks?.length || f.datesMentioned?.length) ? (
            <Card title={t('joya.legal.facts')}>
              {f.nextHearing ? (
                <div className={c.fact}>
                  <strong>{t('joya.legal.nextHearing')}</strong>{' '}
                  <Term>
                    {fmtDay(f.nextHearing.date)} {f.nextHearing.time}
                  </Term>{' '}
                  <span dir="auto">
                    {[f.nextHearing.type, f.nextHearing.judge, f.nextHearing.hall].filter(Boolean).join(' · ')}
                    {f.nextHearing.source === 'paper' && f.nextHearing.papers?.length ? ` (${t('joya.legal.cal.byPaper', { type: f.nextHearing.papers[f.nextHearing.papers.length - 1].type, d: fmtDay(f.nextHearing.papers[f.nextHearing.papers.length - 1].date) })})` : ''}
                  </span>
                  {f.nextHearing.check ? <p className={c.check} dir="auto">⚠ {t('joya.legal.cal.check')}: {f.nextHearing.check}</p> : null}
                </div>
              ) : null}
              {f.tasks?.length ? (
                <div>
                  <div className={c.label}>{t('joya.legal.cal.caseTasks')}</div>
                  {f.tasks.map((x) => (
                    <div key={x.key} className={c.fact} dir="auto">
                      <Term>{fmtDay(x.date)}</Term> — {x.what}
                      {x.whoHe ? ` (${x.whoHe})` : ''}
                      <span className={c.paperSub}> · {t('joya.legal.cal.byPaper', { type: x.from.type, d: fmtDay(x.from.date) })}</span>
                    </div>
                  ))}
                </div>
              ) : null}
              {f.checks?.length ? (
                <div>
                  <div className={c.label}>⚠ {t('joya.legal.cal.check')}</div>
                  {f.checks.map((k, i) => (
                    <p key={i} className={c.check} dir="auto">
                      <Term>{fmtDay(k.date)}</Term> — {k.why}
                    </p>
                  ))}
                </div>
              ) : null}
              {!f.hearings?.length && f.datesMentioned?.length ? (
                <div>
                  <div className={c.label}>{t('joya.legal.datesMentioned')}</div>
                  {f.datesMentioned.map((m) => (
                    <div key={m.date} className={c.fact} dir="auto">
                      <Term>{fmtDay(m.date)}</Term> — {m.text}
                    </div>
                  ))}
                </div>
              ) : null}
              <KeyPaper label={t('joya.legal.verdict')} d={f.verdict} classes={c} t={t} />
              {f.lastDecision && f.lastDecision.documentID !== f.verdict?.documentID ? <KeyPaper label={t('joya.legal.lastDecision')} d={f.lastDecision} classes={c} t={t} /> : null}
              {f.hearings?.length ? (
                <div>
                  <div className={c.label}>{t('joya.legal.hearings.all')}</div>
                  {f.hearings
                    .slice()
                    .reverse()
                    .map((h, i) => (
                      <div key={i} className={`${c.fact} ${/בוטל|בטל|נדחה/.test(h.status || '') ? c.itemDone : ''}`} dir="auto">
                        <Term>
                          {fmtDay(h.date)} {h.time}
                        </Term>{' '}
                        · {[h.type, h.status, h.judge, h.hall].filter(Boolean).join(' · ')}
                        {h.movedTo ? ` · ${t('joya.legal.cal.movedTo', { d: fmtDay(h.movedTo) })}` : ''}
                        {h.link ? <> · <a className={c.itemLink} href={h.link} target="_blank" rel="noopener noreferrer">{t('joya.legal.cal.zoom')}</a></> : null}
                        <span className={c.paperSub}> · {h.source === 'court' ? t('joya.legal.cal.src.court') : h.papers?.length ? t('joya.legal.cal.byPaper', { type: h.papers[h.papers.length - 1].type, d: fmtDay(h.papers[h.papers.length - 1].date) }) : t('joya.legal.cal.src.paper')}</span>
                        {h.check ? <span className={c.check}> ⚠ {h.check}</span> : null}
                      </div>
                    ))}
                </div>
              ) : null}
            </Card>
          ) : null}
          {x.documents?.length ? (
            <Card title={t('joya.legal.papersTitle', { n: x.documents.length })}>
              <div className={c.bar}>
                <Tabs tabs={['all', 'main', 'key'].map((k) => [k, t(`joya.legal.filter.${k}`)])} value={only} onChange={setOnly} />
                <div className={c.search}>
                  <Input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={t('joya.legal.searchPapers')} aria-label={t('joya.legal.searchPapers')} dir="auto" />
                </div>
              </div>
              {!docs.length ? <Empty>{t('joya.legal.nonePapers')}</Empty> : null}
              {docs.map((d) => (
                <Paper key={d.documentID} d={d} classes={c} t={t} />
              ))}
              {x.missing?.length ? <p className={c.hint}>{t('joya.legal.missing', { n: x.missing.length })}</p> : null}
            </Card>
          ) : null}
        </>
      ) : null}
    </Page>
  );
}

const TABS = ['cases', 'calendar'];

export default function Legal() {
  const theme = useTheme();
  const c = useStyles(theme);
  const { t } = useT();
  const [sp, setSp] = useSearchParams();
  const tab = TABS.includes(sp.get('tab')) ? sp.get('tab') : sp.get('tab') === 'hearings' ? 'calendar' : 'cases'; // the old link to the hearings tab
  return (
    <Page title={t('joya.nav.legalManage')} sticky tabs={<Tabs tabs={TABS.map((k) => [k, t(`joya.legal.tab.${k}`)])} value={tab} onChange={(k) => setSp(k === 'cases' ? {} : { tab: k }, { replace: true })} />}>
      {tab === 'cases' ? <CaseList classes={c} t={t} /> : null}
      {tab === 'calendar' ? <Calendar classes={c} t={t} /> : null}
    </Page>
  );
}
