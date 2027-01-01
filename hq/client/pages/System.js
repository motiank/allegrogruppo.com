// /system — how fresh every data source is (owner 2026-11-18: "a system option in the main menu which displays this
// data"): the Hashavshevet copy, the bank files uploaded in the admin, Tabit, Beecomm, the Drive indexes and the fixed
// files — up to which date each one reaches, when it was last loaded, how many rows, and a state (fresh / late / stale).
// The admin computes it (admin/server/modules/dataFreshness.js) through /api/joya/system/freshness; chain admin only.
import React from 'react';
import { createUseStyles, useTheme } from 'react-jss';
import { api } from '../api.js';
import { useT } from '../i18n/index.js';
import { DataTable, Page, Card, Btn, Badge, Loading, ErrorBox, useLoad, fmtDay, fmtWhen } from '../ui.js';
import { BUILD, checkForUpdate, reloadApp } from '../version.js';
import LegalUpdate from '../LegalUpdate.js';
import BankUpdate from '../BankUpdate.js';
import BeecommUpdate from '../BeecommUpdate.js';

const useStyles = createUseStyles((theme) => ({
  note: { fontSize: '0.82rem', color: theme.textSecondary, margin: '0 0 0.6rem', lineHeight: 1.5 },
  notes: { margin: 0, paddingInlineStart: '1.2rem', fontSize: '0.86rem', lineHeight: 1.6 },
  table: { width: '100%', borderCollapse: 'collapse', fontSize: '0.84rem' },
  th: { textAlign: 'start', fontWeight: 650, color: theme.textSecondary, padding: '0.35rem 0.4rem', borderBottom: `1px solid ${theme.border}`, whiteSpace: 'nowrap' },
  td: { padding: '0.4rem 0.4rem', borderBottom: `1px solid ${theme.border}`, verticalAlign: 'top' },
  num: { whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' },
  detail: { color: theme.textSecondary, fontSize: '0.78rem' },
  err: { color: '#f2a3a8', fontSize: '0.78rem' },
  age: { color: theme.textSecondary, fontSize: '0.74rem', display: 'block' },
  wrap: { overflowX: 'auto' },
  ver: { display: 'flex', gap: '1rem', flexWrap: 'wrap', alignItems: 'center', fontSize: '0.86rem', marginBottom: '0.3rem' },
  ok: { color: '#3fb950' },
}));

const TONE = { ok: 'ok', late: 'warn', stale: 'bad', missing: 'bad', error: 'bad', fixed: 'muted' };

// the app's own version: this bundle's build id against the server's (client/version.js); the button checks now and loads
// the new build when there is one (owner 2026-11-18: "an app update button in the System page")
function AppVersion({ c }) {
  const { t } = useT();
  const [state, setState] = React.useState({ busy: false, result: null, error: null });
  const check = async () => {
    setState({ busy: true, result: null, error: null });
    try {
      const r = await checkForUpdate();
      if (r.isNew) { await reloadApp(); return; }
      setState({ busy: false, result: r, error: null });
    } catch (e) {
      setState({ busy: false, result: null, error: e });
    }
  };
  return (
    <Card title={t('joya.update.cardTitle')} right={<Btn small kind="primary" onClick={check} disabled={state.busy}>{state.busy ? t('joya.update.checking') : t('joya.update.button')}</Btn>}>
      <div className={c.ver}>
        <span>{t('joya.update.current')}: <bdi dir="ltr">{BUILD}</bdi></span>
        {state.result ? <span className={c.ok}>{t('joya.update.upToDate', { when: state.result.builtAt ? fmtWhen(state.result.builtAt) : '' })}</span> : null}
        {state.error ? <span className={c.err}>{String(state.error.message || state.error)}</span> : null}
      </div>
      <p className={c.note}>{t('joya.update.hint')}</p>
    </Card>
  );
}

// the AI team's usage (owner 2026-12-03): questions, cost and seconds per member, and the model steps — from the answers' meta
function TeamUsage({ c }) {
  const { t, dir } = useT();
  const r = useLoad(() => api('/ai/team/usage?days=30'), []);
  if (r.loading && !r.data) return <Card title={t('joya.team.cardTitle', { days: 30 })}><Loading /></Card>;
  if (r.error) return <Card title={t('joya.team.cardTitle', { days: 30 })}><ErrorBox error={r.error} /></Card>;
  const d = r.data;
  if (!d) return null;
  const money = (x) => (x == null ? '—' : `$${Number(x).toFixed(x >= 10 ? 2 : 3)}`);
  const row = (x, key, name) => ({
    key,
    cells: [
      { node: name },
      { num: true, node: Number(x.questions).toLocaleString('en-US') },
      { num: true, node: Number(x.advice).toLocaleString('en-US') },
      { num: true, node: money(x.costUsd) },
      { num: true, node: money(x.avgCostUsd) },
      { num: true, node: x.avgSeconds },
      { num: true, node: Number(x.unverified).toLocaleString('en-US') },
    ],
  });
  return (
    <Card title={t('joya.team.cardTitle', { days: d.days })}>
      <DataTable
        dir={dir}
        head={[t('joya.team.col.member'), t('joya.team.col.questions'), t('joya.team.col.advice'), t('joya.team.col.cost'), t('joya.team.col.avgCost'), t('joya.team.col.seconds'), t('joya.team.col.unverified')]}
        rows={[...d.roles.map((x) => row(x, x.role, t(`joya.team.role.${x.role}`))), row(d.total, 'total', t('joya.team.total'))]}
      />
      {d.models?.length ? (
        <DataTable
          dir={dir}
          head={[t('joya.team.col.step'), t('joya.team.col.model'), t('joya.team.col.calls'), t('joya.team.col.cost'), t('joya.team.col.tokens')]}
          rows={d.models.map((m) => ({
            key: `${m.step}|${m.model}`,
            cells: [{ node: t(`joya.team.step.${m.step}`) }, { node: <bdi dir="ltr">{m.model}</bdi> }, { num: true, node: Number(m.calls).toLocaleString('en-US') }, { num: true, node: money(m.costUsd) }, { num: true, node: `${Number(m.inputTokens).toLocaleString('en-US')} / ${Number(m.outputTokens).toLocaleString('en-US')}` }],
          }))}
        />
      ) : null}
      <p className={c.note}>{t('joya.team.note')}</p>
    </Card>
  );
}

// the users' thumbs on the answers (owner 2026-12-31): the 👎 with their reasons first — the wrong answers, collected at last
function FeedbackList({ c }) {
  const { t, dir } = useT();
  const r = useLoad(() => api('/ai/feedback?days=30'), []);
  const title = t('joya.feedback.cardTitle', { days: 30 });
  if (r.loading && !r.data) return <Card title={title}><Loading /></Card>;
  if (r.error) return <Card title={title}><ErrorBox error={r.error} /></Card>;
  const d = r.data;
  if (!d) return null;
  const items = [...d.items].sort((a, b) => (a.vote === b.vote ? b.id - a.id : a.vote === 'down' ? -1 : 1));
  return (
    <Card title={title}>
      <p className={c.note}>{t('joya.feedback.summary', { up: d.up, down: d.down })}</p>
      {items.length ? (
        <DataTable
          dir={dir}
          head={[t('joya.feedback.col.vote'), t('joya.feedback.col.when'), t('joya.feedback.col.user'), t('joya.feedback.col.question'), t('joya.feedback.col.reason'), t('joya.feedback.col.member')]}
          rows={items.map((x) => ({
            key: x.id,
            cells: [
              { node: x.vote === 'down' ? '👎' : '👍' },
              { node: fmtWhen(x.askedAt) },
              { node: x.username },
              { node: <span title={x.answerStart}>{x.question}</span> },
              { node: x.reason || '—' },
              { node: x.role ? t(`joya.team.role.${x.role}`) : '—' },
            ],
          }))}
        />
      ) : (
        <p className={c.note}>{t('joya.feedback.none')}</p>
      )}
    </Card>
  );
}

export default function System() {
  const theme = useTheme();
  const c = useStyles(theme);
  const { t, lang, dir } = useT();
  const r = useLoad(() => api('/system/freshness'), []);
  const label = (x) => (lang === 'en' && x.labelEn ? x.labelEn : x.label);
  const age = (x) => (x.ageDays == null ? '' : x.ageDays === 0 ? t('joya.system.today') : t('joya.system.ago', { n: x.ageDays }));
  return (
    <Page
      title={t('joya.system.title')}
      sub={r.data ? t('joya.system.sub', { when: fmtWhen(r.data.generatedAt) }) : null}
      actions={<Btn small onClick={r.reload} disabled={r.loading}>{t('joya.system.refresh')}</Btn>}
    >
      {r.loading && !r.data ? <Loading /> : null}
      {r.error ? <ErrorBox error={r.error} /> : null}
      <AppVersion c={c} />
      <TeamUsage c={c} />
      <FeedbackList c={c} />
      <BankUpdate />
      <BeecommUpdate onDone={r.reload} />
      <LegalUpdate />
      {r.data ? (
        <>
          {r.data.notes?.length ? (
            <Card title={t('joya.system.notes')}>
              <ul className={c.notes}>{r.data.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
            </Card>
          ) : null}
          {r.data.groups.map((g) => (
            <Card key={g.key} title={label(g)}>
              {/* ui.js DataTable: wrapping cells, a card list on a narrow screen (owner 2026-11-28: no horizontal scroll) */}
              <DataTable
                dir={dir}
                head={[t('joya.system.col.source'), t('joya.system.col.lastDate'), t('joya.system.col.lastUpdate'), t('joya.system.col.count'), t('joya.system.col.state'), t('joya.system.col.detail')]}
                rows={g.items.map((x) => ({
                  key: x.key,
                  cells: [
                    { node: label(x) },
                    { num: true, node: <>{x.lastDate ? fmtDay(x.lastDate) : '—'}{x.lastDate ? <span className={c.age}>{age(x)}</span> : null}</> },
                    { num: true, node: <>{x.lastUpdate ? fmtWhen(x.lastUpdate) : '—'}{!x.lastDate && x.lastUpdate ? <span className={c.age}>{age(x)}</span> : null}</> },
                    { num: true, node: x.count == null ? '—' : Number(x.count).toLocaleString('en-US') },
                    { node: <Badge tone={TONE[x.state] || 'muted'} title={x.expectedDays != null ? t('joya.system.expected', { n: x.expectedDays }) : undefined}>{t(`joya.system.state.${x.state}`)}</Badge> },
                    { className: c.detail, node: <>{x.detail || ''}{x.error ? <div className={c.err}>{x.error}</div> : null}</> },
                  ],
                }))}
              />
            </Card>
          ))}
          <p className={c.note}>{t('joya.system.legend')}</p>
        </>
      ) : null}
    </Page>
  );
}
