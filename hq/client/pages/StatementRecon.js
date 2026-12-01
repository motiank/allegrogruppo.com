// The התאמת כרטסות page (owner 2026-12-02: "a dedicated interface like the bank recon: once I upload a supplier or customer
// כרטסת and ask for a reconciliation, the answer opens the page or links to it; a filter tool and sections: 1. on our side
// and missing on the other side, 2. the opposite, 3. common"). Data: GET /api/joya/finance/statement-recon?request=<id>
// (src/services/statementRecon.js) = the comparison a chat answer already holds (shared/statementCompare.js), with the
// matched pairs the chat never shows. Without ?request= the page lists the last comparisons asked in the chat. The filters
// (lib/statementRecon.js) work in the browser: a search box, the kind in the table head, a day window in the table head
// (client/HeadFilter.js); every section is a ui.js DataTable with a total row; the picks live in the URL.
import React, { useMemo, useState } from 'react';
import { createUseStyles, useTheme } from 'react-jss';
import { Link, useSearchParams } from 'react-router-dom';
import { api, qs } from '../api.js';
import { useT, Term } from '../i18n/index.js';
import { Page, Card, Btn, Badge, Select, Input, Loading, Empty, ErrorBox, DataTable, useLoad, fmtILS, fmtDay, fmtWhen } from '../ui.js';
import { ChequeThumb } from '../ChequeCards.js';
import { HeadFilter, DateHeadFilter } from '../HeadFilter.js';
import { SECTIONS, filterRows, totalsOf, kindFacets, detailFacets, periodOf, isTransfer } from '../../lib/statementRecon.js';

const useStyles = createUseStyles((theme) => ({
  bar: { display: 'flex', gap: '0.6rem', flexWrap: 'wrap', alignItems: 'center', margin: '0 0 0.6rem' },
  search: { flex: '1 1 260px', minWidth: 0 },
  counts: { color: theme.textSecondary, fontSize: '0.84rem', margin: '0 0 0.5rem' },
  balance: { display: 'flex', gap: '1rem 1.6rem', flexWrap: 'wrap', fontSize: '0.86rem', alignItems: 'baseline' },
  bal: { display: 'flex', flexDirection: 'column', gap: '0.1rem' },
  balLabel: { color: theme.textSecondary, fontSize: '0.74rem' },
  balVal: { fontWeight: 650, fontSize: '0.98rem' },
  balNote: { color: theme.textSecondary, fontSize: '0.76rem', flexBasis: '100%' },
  bad: { color: '#f2a3a8' },
  good: { color: '#3fb950' },
  dim: { color: theme.textSecondary, fontSize: '0.78rem' },
  payee: { display: 'block', color: theme.textSecondary, fontSize: '0.76rem' },
  missing: { display: 'inline-block', marginInlineStart: '0.4rem', padding: '0 0.4rem', borderRadius: 999, fontSize: '0.7rem', fontWeight: 650, color: '#f2a3a8', background: '#3a1f22', whiteSpace: 'nowrap', verticalAlign: 'middle' },
  transfers: { display: 'flex', gap: '0.6rem', flexWrap: 'wrap', alignItems: 'center', fontSize: '0.84rem', margin: '0 0 0.5rem' },
  paid: { display: 'inline-block', marginInlineStart: '0.4rem', padding: '0 0.4rem', borderRadius: 999, fontSize: '0.7rem', fontWeight: 650, color: '#3fb950', background: 'rgba(63,185,80,0.12)', whiteSpace: 'nowrap', verticalAlign: 'middle' },
  secHead: { display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap', fontSize: '0.84rem', fontWeight: 400, color: theme.textSecondary },
  sum: { fontWeight: 650, color: theme.text },
  foot: { fontWeight: 700 },
  cardsBar: { display: 'flex', gap: '0.9rem', flexWrap: 'wrap', alignItems: 'center', padding: '0.4rem 0.6rem', fontSize: '0.82rem', fontWeight: 650 },
  question: { color: theme.textSecondary, fontSize: '0.8rem', margin: '0 0 0.6rem', overflowWrap: 'anywhere' },
  list: { display: 'grid', gap: '0.6rem' },
  item: { display: 'flex', gap: '0.6rem 1rem', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' },
  itemMain: { display: 'flex', flexDirection: 'column', gap: '0.15rem', minWidth: 0, flex: '1 1 260px' },
  itemTitle: { fontWeight: 650 },
  sub: { color: theme.textSecondary, fontSize: '0.78rem', overflowWrap: 'anywhere' },
  notes: { color: theme.textSecondary, fontSize: '0.8rem', margin: '0.4rem 0 0' },
}));

const SEP = '|';
const setParam = (v) => (v ? v.split(SEP).filter(Boolean) : []);
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export default function StatementRecon() {
  const theme = useTheme();
  const c = useStyles(theme);
  const { t, dir } = useT();
  const [sp, setSp] = useSearchParams();
  const request = /^\d+$/.test(sp.get('request') || '') ? sp.get('request') : null;
  if (!request) return <ReconList c={c} t={t} />;
  return <ReconPage c={c} t={t} dir={dir} sp={sp} setSp={setSp} request={request} />;
}

/** The last comparisons asked in the chat: one card each, a button opens the page of that question. */
function ReconList({ c, t }) {
  const r = useLoad(() => api('/finance/statement-recon'), []);
  const list = r.data?.recons || [];
  return (
    <Page title={t('joya.sr.listTitle')} sub={t('joya.sr.listSub')}>
      {r.loading && !r.data ? <Loading /> : null}
      {r.error ? <ErrorBox error={r.error} /> : null}
      {r.data && !list.length ? <Empty>{t('joya.sr.listEmpty')}</Empty> : null}
      {list.length ? (
        <div className={c.list}>
          {list.map((x) => (
            <Card key={x.id}>
              <div className={c.item}>
                <div className={c.itemMain}>
                  <span className={c.itemTitle} dir="auto">
                    {x.companies.map((co) => `${co.party || co.account?.name || '—'} (${t(`joya.sr.${co.perspective}`)})`).join(' · ')}
                  </span>
                  <span className={c.sub} dir="auto">
                    {x.companies.map((co) => co.company).filter(Boolean).join(', ')}
                    {x.companies[0]?.period?.from ? <> · <Term>{fmtDay(x.companies[0].period.from)}</Term> – <Term>{fmtDay(x.companies[0].period.to)}</Term></> : null}
                    {' · '}<Term>{fmtWhen(x.createdAt)}</Term> · {x.username}
                  </span>
                  {x.companies[0]?.counts ? <span className={c.sub}>{countsLine(t, x.companies[0].counts)}</span> : null}
                  <span className={c.sub} dir="auto">{x.question}</span>
                </div>
                <Link to={`/accounting/statement-recon?request=${x.id}`}><Btn small kind="primary">{t('joya.sr.open')}</Btn></Link>
              </div>
            </Card>
          ))}
        </div>
      ) : null}
    </Page>
  );
}

const countsLine = (t, k) => t('joya.sr.counts', { ours: k.ours ?? 0, theirs: k.theirs ?? 0, matched: k.matched ?? 0, onlyOurs: k.onlyOurs ?? 0, onlyTheirs: k.onlyTheirs ?? 0, amountDiffers: k.amountDiffers ?? 0 });

/** One question's comparison: the summary, the balance, the filters and the four sections. */
function ReconPage({ c, t, dir, sp, setSp, request }) {
  const companyKey = sp.get('company') || '';
  const q = sp.get('q') || '';
  const kinds = useMemo(() => new Set(setParam(sp.get('kinds'))), [sp]);
  const details = useMemo(() => new Set(setParam(sp.get('details'))), [sp]);
  const from = DAY.test(sp.get('from') || '') ? sp.get('from') : null;
  const to = DAY.test(sp.get('to') || '') ? sp.get('to') : null;
  const closed = useMemo(() => new Set(setParam(sp.get('closed'))), [sp]);
  const set = (patch) => {
    const next = { request, company: companyKey, q, kinds: [...kinds].join(SEP), details: [...details].join(SEP), from: from || '', to: to || '', closed: [...closed].join(SEP), ...patch };
    setSp(Object.fromEntries(Object.entries(next).filter(([, v]) => v)), { replace: true });
  };
  const r = useLoad(() => api(`/finance/statement-recon${qs({ request })}`), [request]);
  const d = r.data;
  const companies = d?.companies || [];
  const co = companies.find((x) => x.companyKey === companyKey) || companies[0] || null;
  const party = co?.party || co?.account?.name || '—';
  const sections = co?.sections || { onlyOurs: [], onlyTheirs: [], amountDiffers: [], matched: [] };
  const allRows = useMemo(() => SECTIONS.flatMap((s) => sections[s] || []), [sections]);
  // the head filter lists its values as they are, so the kinds are offered by their words and mapped back to the keys
  const kindLabel = (k) => t(`joya.sr.kind.${k}`);
  const kindOptions = useMemo(() => kindFacets(allRows).map((f) => ({ value: kindLabel(f.kind), count: f.count })), [allRows, t]); // eslint-disable-line react-hooks/exhaustive-deps
  const kindOfLabel = (label) => ['charge', 'payment'].find((k) => kindLabel(k) === label) || label;
  const span = useMemo(() => periodOf(allRows), [allRows]);
  const period = { from: co?.period?.from || span.from, to: co?.period?.to || span.to };
  const filtered = !!(q || kinds.size || details.size || from || to);
  const filters = { q, kinds, details, from, to };
  const kindFilter = <HeadFilter label={t('joya.sr.col.kind')} options={kindOptions} selected={kinds.size ? new Set([...kinds].map(kindLabel)) : null} onChange={(s) => set({ kinds: s ? [...s].map(kindOfLabel).join(SEP) : '' })} />;
  // the details column's filter (owner 2026-12-02: "a header filter on the details like the type field"): the distinct details of every section
  const detailOptions = useMemo(() => detailFacets(allRows).map((f) => ({ value: f.name, count: f.count })), [allRows]);
  const detailFilter = <HeadFilter label={t('joya.sr.col.details')} options={detailOptions} selected={details.size ? details : null} onChange={(s) => set({ details: s ? [...s].join(SEP) : '' })} />;
  const dateFilter = (label) => (
    <DateHeadFilter
      label={label}
      value={{ from: from || period.from || '', to: to || period.to || '' }}
      presets={period.from && period.to ? [{ key: 'all', label: t('joya.sr.preset.all'), from: period.from, to: period.to }] : []}
      activeKey={!from && !to ? 'all' : null}
      isDefault={!from && !to}
      onChange={(w) => set({ from: w.from === period.from && w.to === period.to ? '' : w.from, to: w.from === period.from && w.to === period.to ? '' : w.to })}
    />
  );
  const bal = co?.balance || null;
  const toneOf = (v) => (v == null ? '' : Math.abs(v) < 0.5 ? c.good : c.bad);
  return (
    <Page
      title={t('joya.sr.title')}
      back="/accounting/statement-recon"
      sub={co ? t('joya.sr.sub', { company: co.company || '', kind: t(`joya.sr.${co.perspective}`), party, from: period.from ? fmtDay(period.from) : '—', to: period.to ? fmtDay(period.to) : '—' }) : null}
      actions={companies.length > 1 ? (
        <Select value={co?.companyKey || ''} onChange={(e) => set({ company: e.target.value })} aria-label={t('joya.sr.company')}>
          {companies.map((x) => <option key={x.companyKey} value={x.companyKey}>{x.company}</option>)}
        </Select>
      ) : null}
    >
      {r.loading && !d ? <Loading /> : null}
      {r.error ? <ErrorBox error={r.error} /> : null}
      {d && !co ? <Empty>{t('joya.sr.notFound')}{d.notes?.length ? ` — ${d.notes.map((n) => `${n.company || ''}: ${n.note}`).join('; ')}` : ''}</Empty> : null}
      {co ? (
        <>
          <div className={c.question} dir="auto">{t('joya.sr.question')}: {d.request.question} · <Term>{fmtWhen(d.request.createdAt)}</Term></div>
          <div className={c.counts}>{countsLine(t, co.counts || {})}</div>
          {co.transfers ? (
            <div className={c.transfers}>
              <span>{co.transfers.total ? t('joya.sr.transfers', { found: co.transfers.found, total: co.transfers.total }) : t('joya.sr.transfersNone')}</span>
              {co.transfers.total ? (co.transfers.missing ? <Badge tone="bad">{t('joya.sr.transfersMissing', { n: co.transfers.missing })}</Badge> : <Badge tone="ok">{t('joya.sr.transfersAll')}</Badge>) : null}
              {co.transfers.missing ? <Btn small onClick={() => set({ q: q === 'לא נמצא בבנק' ? '' : 'לא נמצא בבנק' })}>{t('joya.sr.showMissing')}</Btn> : null}
              {co.bankWindow ? <span className={c.dim} title={t('joya.sr.bankWindow', { from: fmtDay(co.bankWindow.from), to: fmtDay(co.bankWindow.to) })}>({t('joya.sr.bankWindow', { from: fmtDay(co.bankWindow.from), to: fmtDay(co.bankWindow.to) })})</span> : null}
            </div>
          ) : null}
          <Card title={t('joya.sr.balance.title')}>
            <div className={c.balance}>
              <div className={c.bal}><span className={c.balLabel}>{t('joya.sr.balance.theirs')}</span><span className={c.balVal}>{fmtILS(bal?.theirs)}</span></div>
              <div className={c.bal}><span className={c.balLabel}>{t('joya.sr.balance.ours')}</span><span className={c.balVal}>{fmtILS(bal?.ours)}</span></div>
              <div className={c.bal}><span className={c.balLabel}>{t('joya.sr.balance.difference')}</span><span className={`${c.balVal} ${toneOf(bal?.difference)}`}>{fmtILS(bal?.difference)}</span></div>
              <div className={c.bal}><span className={c.balLabel}>{t('joya.sr.balance.explained')}</span><span className={c.balVal}>{fmtILS(bal?.explainedByDifferences)}</span></div>
              <div className={c.bal}><span className={c.balLabel}>{t('joya.sr.balance.unexplained')}</span><span className={`${c.balVal} ${toneOf(bal?.unexplained)}`}>{fmtILS(bal?.unexplained)}</span></div>
              <span className={c.balNote}>{t('joya.sr.balance.note', { debt: t(`joya.sr.debt.${co.perspective}`) })}</span>
            </div>
            {co.warnings?.length ? <div className={c.notes}>{co.warnings.map((w) => w.message || w.text || w.code || String(w)).join(' · ')}</div> : null}
          </Card>
          <div className={c.bar}>
            <div className={c.search}><Input value={q} placeholder={t('joya.sr.search')} onChange={(e) => set({ q: e.target.value })} dir="auto" style={{ width: '100%' }} /></div>
            {filtered ? <Badge tone="info">{t('joya.sr.filtered')}</Badge> : null}
            {filtered ? <Btn small onClick={() => set({ q: '', kinds: '', details: '', from: '', to: '' })}>{t('joya.sr.clear')}</Btn> : null}
          </div>
          {SECTIONS.map((s) => (
            <Section
              key={s}
              c={c}
              t={t}
              dir={dir}
              name={s}
              party={party}
              rows={sections[s] || []}
              filters={filters}
              filtered={filtered}
              open={!closed.has(s)}
              onToggle={() => set({ closed: (closed.has(s) ? [...closed].filter((x) => x !== s) : [...closed, s]).join(SEP) })}
              kindFilter={kindFilter}
              detailFilter={detailFilter}
              dateFilter={dateFilter}
            />
          ))}
        </>
      ) : null}
    </Page>
  );
}

/** One section: a card with the count and the sums in its head, a show / hide button, and the table of its rows. */
function Section({ c, t, dir, name, party, rows, filters, filtered, open, onToggle, kindFilter, detailFilter, dateFilter }) {
  const shown = useMemo(() => filterRows(rows, filters), [rows, filters]);
  const tot = useMemo(() => totalsOf(shown), [shown]);
  const [cards, setCards] = useState(false);
  const title = t(`joya.sr.section.${name}`, { party });
  const kindCell = (x) => ({ node: t(`joya.sr.kind.${x.kind === 'charge' ? 'charge' : 'payment'}`) });
  const refCell = (v) => ({ node: v ? <Term>{v}</Term> : '', num: true });
  const dayCell = (v) => ({ node: v ? <Term>{fmtDay(v)}</Term> : '', num: true });
  // the details cell: the words of the line, the ledger type, and — when a scanned cheque fits the payment — the 📷 icon that
  // opens the picture (owner 2026-12-02: "the cheque image, an icon within the details field"); the cheque's number and bank
  // day are written only when the line's own reference is not that number
  const detailsCell = (x) => {
    const a = x.archiveCheque;
    const text = x.description || x.oursDescription || '';
    const hint = a && !a.byNumber ? `${t('joya.sr.cheque', { cheque: a.cheque, date: a.bankDate ? fmtDay(a.bankDate) : '—' })}${a.payee ? ` · ${a.payee}` : ''}${a.unsure ? ` (${t('joya.sr.chequeUnsure')})` : ''}` : '';
    const tip = [x.oursDescription && x.description && x.description !== x.oursDescription ? x.oursDescription : '', a ? `${t('joya.sr.cheque', { cheque: a.cheque, date: a.bankDate ? fmtDay(a.bankDate) : '—' })}${a.payee ? ` · ${a.payee}` : ''}${a.inBooks ? ` · ${t('joya.sr.chequeInBooks')}` : ''}` : ''].filter(Boolean).join(' · ');
    return {
      title: tip || undefined,
      node: (
        <span dir="auto">
          {text}
          {x.type ? <span className={c.dim}> · {x.type}</span> : null}
          {a?.imageId ? <> <ChequeThumb row={a} icon /></> : null}
          {x.bankMissing ? <span className={c.missing} title={t('joya.sr.bankMissingTip')}>✗ {t('joya.sr.bankMissing')}</span> : null}
          {x.paid && isTransfer(x) ? <span className={c.paid} title={t('joya.sr.verifiedTip', { date: fmtDay(x.paid.date) })}>✓ {t('joya.sr.verified', { date: fmtDay(x.paid.date) })}</span> : null}
          {x.paid && !isTransfer(x) ? <span className={c.paid} title={t(x.paid.source === 'archive' ? 'joya.sr.paidArchiveTip' : 'joya.sr.paidTip', { date: fmtDay(x.paid.date) })}>✓ {t('joya.sr.paid', { date: fmtDay(x.paid.date) })}</span> : null}
          {hint ? <span className={c.payee}>{hint}</span> : null}
        </span>
      ),
    };
  };
  let head;
  let body;
  let foot;
  if (name === 'amountDiffers') {
    head = [dateFilter(t('joya.sr.col.date')), t('joya.sr.col.reference'), detailFilter, kindFilter, t('joya.sr.col.theirsAmount'), t('joya.sr.col.oursAmount'), t('joya.sr.col.difference')];
    body = shown.map((x) => ({ key: x.id, cells: [dayCell(x.date), refCell(x.reference || x.oursReference), detailsCell(x), kindCell(x), { node: fmtILS(x.theirsAmount), num: true }, { node: fmtILS(x.oursAmount), num: true }, { node: <span className={c.bad}>{fmtILS(x.difference)}</span>, num: true }] }));
    foot = { className: c.foot, cells: [{ node: `${t('joya.sr.total')} (${tot.count})` }, { node: '' }, { node: '' }, { node: '' }, { node: '' }, { node: '' }, { node: fmtILS(tot.difference), num: true }] };
  } else if (name === 'matched') {
    head = [dateFilter(t('joya.sr.col.theirsDate')), t('joya.sr.col.oursDate'), t('joya.sr.col.reference'), detailFilter, kindFilter, t('joya.sr.col.amount'), t('joya.sr.col.how')];
    body = shown.map((x) => ({ key: x.id, cells: [dayCell(x.date), dayCell(x.oursDate), refCell(x.reference || x.oursReference), detailsCell(x), kindCell(x), { node: fmtILS(x.amount), num: true }, { node: <span className={c.dim}>{t(`joya.sr.how.${x.how || 'other'}`)}</span> }] }));
    foot = { className: c.foot, cells: [{ node: `${t('joya.sr.total')} (${tot.count})` }, { node: '' }, { node: '' }, { node: <span className={c.dim}>{t('joya.sr.totalCharges')} {fmtILS(tot.charges)} · {t('joya.sr.totalPayments')} {fmtILS(tot.payments)}</span> }, { node: '' }, { node: fmtILS(tot.net), num: true }, { node: '' }] };
  } else {
    head = [dateFilter(t('joya.sr.col.date')), t('joya.sr.col.reference'), detailFilter, kindFilter, t('joya.sr.col.amount')];
    body = shown.map((x) => ({ key: x.id, cells: [dayCell(x.date), refCell(x.reference), detailsCell(x), kindCell(x), { node: fmtILS(x.amount), num: true }] }));
    foot = { className: c.foot, cells: [{ node: `${t('joya.sr.total')} (${tot.count})` }, { node: '' }, { node: <span className={c.dim}>{t('joya.sr.totalCharges')} {fmtILS(tot.charges)} · {t('joya.sr.totalPayments')} {fmtILS(tot.payments)}</span> }, { node: t('joya.sr.net') }, { node: fmtILS(tot.net), num: true }] };
  }
  const headLine = (
    <span className={c.secHead}>
      <span className={c.sum}>{filtered ? t('joya.sr.section.countOf', { n: shown.length, all: rows.length }) : t('joya.sr.section.count', { n: rows.length })}</span>
      {name === 'amountDiffers' ? <span>{t('joya.sr.col.difference')}: <span className={c.sum}>{fmtILS(tot.difference)}</span></span> : <span>{t('joya.sr.totalCharges')}: <span className={c.sum}>{fmtILS(tot.charges)}</span> · {t('joya.sr.totalPayments')}: <span className={c.sum}>{fmtILS(tot.payments)}</span></span>}
      <Btn small onClick={onToggle}>{open ? t('joya.sr.hide') : t('joya.sr.show')}</Btn>
    </span>
  );
  return (
    <Card title={title} right={headLine}>
      {open ? (
        !rows.length ? <Empty>{t('joya.sr.section.empty')}</Empty> : (
          <>
            {cards || !shown.length ? <div className={c.cardsBar}>{dateFilter(t('joya.sr.col.date'))}{detailFilter}{kindFilter}</div> : null}
            {!shown.length ? <Empty>{t('joya.sr.section.emptyFiltered')}</Empty> : <DataTable dir={dir} onModeChange={setCards} head={head} rows={body} foot={foot} />}
          </>
        )
      ) : null}
    </Card>
  );
}
