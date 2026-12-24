// The legal update card of the System page (owner 2026-11-19: "the initiation will be from the update (legal) button
// on the system page; display it only if it is possible to do it — run on a computer and have the chrome extension
// installed"). The Joya Legal extension (../../legal-extension) marks the page when it is installed; a phone's Chrome
// cannot hold an extension, so the button never shows there. Without the extension the card shows only while an
// update is still being processed, as a status line. Server side: src/services/legalSync.js.
// No archive picker (owner 2026-11-28): the extension opens a probe case of each archive after the login; the one that
// opens says whose login it is, and the run files into that archive.
import React from 'react';
import { createUseStyles, useTheme } from 'react-jss';
import { api } from './api.js';
import { useT } from './i18n/index.js';
import { Card, Btn, Badge, fmtWhen } from './ui.js';

const useStyles = createUseStyles((theme) => ({
  row: { display: 'flex', gap: '0.7rem', flexWrap: 'wrap', alignItems: 'center', fontSize: '0.86rem', marginBottom: '0.4rem' },
  note: { fontSize: '0.82rem', color: theme.textSecondary, margin: '0 0 0.5rem', lineHeight: 1.5 },
  prog: { fontSize: '0.88rem', margin: '0.3rem 0', fontWeight: 600 },
  err: { color: '#f2a3a8', fontSize: '0.82rem' },
  list: { margin: '0.3rem 0 0', padding: 0, listStyle: 'none', fontSize: '0.82rem' },
  li: { display: 'flex', gap: '0.6rem', flexWrap: 'wrap', alignItems: 'center', padding: '0.2rem 0', borderTop: `1px solid ${theme.border}` },
  dim: { color: theme.textSecondary },
}));

const TONE = { open: 'warn', ready: 'warn', taken: 'warn', done: 'ok', failed: 'bad' };
const ACTIVE = ['open', 'ready', 'taken'];
const extVersion = () => document.documentElement.dataset.joyaLegalExt || null;
// the loaded extension against the version the server's code expects (its repo's manifest): older → the button is off and the
// card says to load the extension again (2026-12-23: a copy from before 30.11 ran for weeks — no court hearing list, no old-interface files)
const cmpVer = (a, b) => {
  const x = String(a || '').split('.').map((v) => Number(v) || 0), y = String(b || '').split('.').map((v) => Number(v) || 0);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
  return 0;
};

export default function LegalUpdate() {
  const theme = useTheme();
  const c = useStyles(theme);
  const { t } = useT();
  const [ext, setExt] = React.useState(extVersion());
  const [state, setState] = React.useState(null);
  const [prog, setProg] = React.useState(null); // the extension's last message
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState(null);

  const load = React.useCallback(() => api('/legal/sync/state').then(setState).catch(() => {}), []);

  React.useEffect(() => {
    const on = (ev) => {
      if (ev.source !== window || ev.data?.source !== 'joya-ext') return;
      const m = ev.data;
      if (m.type === 'hello') return setExt(m.version || extVersion());
      if (m.type !== 'progress' || (m.job && m.job !== 'legal')) return; // the same extension also runs the bank update
      setProg(m);
      if (m.phase === 'idle') return setBusy(false); // the extension runs nothing (e.g. after a page reload)
      if (['done', 'error', 'stopped'].includes(m.phase)) { setBusy(false); load(); }
      if (m.phase === 'running') setBusy(true);
    };
    window.addEventListener('message', on);
    window.postMessage({ source: 'joya-page', type: 'hello' }, window.location.origin);
    if (extVersion()) window.postMessage({ source: 'joya-page', type: 'status' }, window.location.origin);
    load();
    return () => window.removeEventListener('message', on);
  }, [load]);

  const active = (state?.batches || []).some((b) => ACTIVE.includes(b.state));
  React.useEffect(() => {
    if (!active && !busy) return undefined;
    const id = setInterval(load, 10000);
    return () => clearInterval(id);
  }, [active, busy, load]);

  const start = async () => {
    setError(null);
    setBusy(true);
    setProg(null);
    try {
      const { plans } = await api('/legal/sync/plan'); // every archive; the extension picks the one the court login belongs to
      const batch = await api('/legal/sync/start', { method: 'POST', body: {} });
      window.postMessage({ source: 'joya-page', type: 'start', job: 'legal', batchId: batch.id, plans, mine: state?.mine || null }, window.location.origin);
      load();
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  };
  const stop = () => window.postMessage({ source: 'joya-page', type: 'stop' }, window.location.origin);
  // an update left in the middle (the court tab or this page was closed): close it by hand
  const cancel = (id) => api(`/legal/sync/${id}/cancel`, { method: 'POST', body: { why: 'cancelled by the user' } }).then(load).catch(setError);
  // a batch that waits for processing blocks a new update of ITS archive; whose archive a new run is, the court login
  // decides (owner 2026-11-28) — so the button stays free, and the extension stops at once when that archive is busy

  if (!state || (!ext && !active)) return null;
  const line = () => {
    if (!prog) return null;
    if (prog.phase === 'done') return t('joya.legalSync.phase.done', { cases: prog.summary?.casesChecked ?? 0, papers: prog.summary?.newPapers ?? 0, calendar: prog.summary?.calendarCases ?? 0 });
    if (prog.phase === 'nomatch') return t('joya.legalSync.phase.nomatch', { people: (state.people || []).join(' / ') });
    if (prog.phase === 'error' && /context invalidated/i.test(prog.text || '')) return t('joya.legalSync.phase.reload'); // the extension was reloaded under the open page
    if (/tab was closed/.test(prog.text || '')) return t('joya.legalSync.tabClosed', { papers: prog.summary?.newPapers ?? 0 });
    const key = `joya.legalSync.phase.${prog.phase}`;
    const s = t(key, { text: prog.text || '' });
    return s === key ? prog.text : s;
  };
  const required = state?.extension?.required || null;
  const oldExt = !!(ext && required && cmpVer(ext, required) < 0);
  const sum = prog?.summary || null;
  const calFails = sum?.calendarFailed?.length || 0;
  const calPartial = sum?.calendarPartial?.length || 0;
  const fails = sum ? (sum.failedCases?.length || 0) + (sum.failedPapers?.length || 0) + calFails + calPartial : 0;
  // why they failed, grouped: "the site answered 403 (277)" — the owner saw only the counts on 2026-11-28
  const whys = () => {
    const m = {};
    for (const x of [...(sum.failedCases || []), ...(sum.failedPapers || []), ...(sum.calendarFailed || []), ...(sum.calendarPartial || [])]) m[x.why || '?'] = (m[x.why || '?'] || 0) + 1;
    return Object.entries(m).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([why, n]) => `${why} (${n})`).join(' · ');
  };
  return (
    <Card
      title={t('joya.legalSync.title')}
      right={
        ext ? (
          busy ? <Btn small onClick={stop}>{t('joya.legalSync.stop')}</Btn> : <Btn small kind="primary" onClick={start} disabled={oldExt}>{t('joya.legalSync.button')}</Btn>
        ) : null
      }
    >
      {ext ? (
        <div className={c.row}>
          {prog?.person ? <Badge tone="ok">{t('joya.legalSync.archiveOf', { person: prog.person })}</Badge> : null}
          <Badge tone={state.agent?.online ? 'ok' : 'warn'} title={state.agent?.lastSeen ? fmtWhen(state.agent.lastSeen) : undefined}>
            {t(state.agent?.online ? 'joya.legalSync.agentOn' : 'joya.legalSync.agentOff')}
          </Badge>
        </div>
      ) : null}
      {oldExt ? <div className={c.err}>{t('joya.legalSync.oldExt', { version: ext, required })}</div> : null}
      {line() ? <div className={c.prog} dir="auto">{line()}</div> : null}
      {sum?.calendarError ? <div className={c.err} dir="auto">{t('joya.legalSync.calendarError', { text: sum.calendarError })}</div> : null}
      {fails ? (
        <div className={c.err}>
          {t('joya.legalSync.failed', { cases: sum.failedCases?.length || 0, papers: sum.failedPapers?.length || 0 })}
          {calFails ? <span> · {t('joya.legalSync.calendarFailed', { n: calFails })}</span> : null}
          {calPartial ? <span> · {t('joya.legalSync.calendarPartial', { n: calPartial })}</span> : null}
          <div dir="auto">{t('joya.legalSync.why', { why: whys() })}</div>
        </div>
      ) : null}
      {error ? <div className={c.err}>{String(error.message || error)}</div> : null}
      {ext ? <p className={c.note}>{t('joya.legalSync.hint')}</p> : null}
      {state.batches?.length ? (
        <ul className={c.list}>
          {state.batches.slice(0, 4).map((b) => (
            <li key={b.id} className={c.li}>
              <span className={c.dim}>{fmtWhen(b.startedAt)}</span>
              <span>{b.person}</span>
              <Badge tone={TONE[b.state] || 'muted'}>{t(`joya.legalSync.state.${b.state}`)}</Badge>
              <span>{b.result?.nothingNew ? t('joya.legalSync.nothing') : t('joya.legalSync.row', { papers: b.files, cases: b.cases })}</span>
              {b.step ? <span className={c.dim} dir="auto">{b.step}</span> : null}
              {b.error ? <span className={c.err} dir="auto">{b.error}</span> : null}
              {b.state === 'open' && !busy ? <Btn small onClick={() => cancel(b.id)}>{t('joya.legalSync.cancel')}</Btn> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </Card>
  );
}
