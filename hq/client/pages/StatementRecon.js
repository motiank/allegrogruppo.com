// The התאמת כרטסות page (owner 2026-12-02: "a dedicated interface like the bank recon: once I upload a supplier or customer
// כרטסת and ask for a reconciliation, the answer opens the page or links to it; a filter tool and sections: 1. on our side
// and missing on the other side, 2. the opposite, 3. common"; then: "adopt the style of the bank recon"). Data:
// GET /api/joya/finance/statement-recon?request=<id> (src/services/statementRecon.js) = the comparison a chat answer already
// holds (shared/statementCompare.js), with the matched pairs the chat never shows, the scanned cheques of the archive, the
// "נפרע" / "מאומת" marks from the bank lines and the transfer check. Without ?request= the page lists the last comparisons.
// The look is the detailed bank reconciliation report's (shared/bankReconHtml.js CSS, class bank-recon: a white sheet,
// a header line, a summary table, a sticky search box, numbered sections with a collapse arrow, bordered tables with
// column filters in the heads — here client/HeadFilter.js — and a total row). The filters (lib/statementRecon.js) work
// in the browser; the picks live in the URL.
import React, { useMemo } from 'react';
import { createUseStyles, useTheme } from 'react-jss';
import { Link, useSearchParams } from 'react-router-dom';
import { api, qs } from '../api.js';
import { useT, Term } from '../i18n/index.js';
import { Page, Card, Btn, Select, Loading, Empty, ErrorBox, useLoad, fmtDay, fmtWhen } from '../ui.js';
import { ChequeThumb } from '../ChequeCards.js';
import { HeadFilter, DateHeadFilter } from '../HeadFilter.js';
import { TableWithTools } from '../TableTools.js';
import { CSS as BANK_RECON_CSS } from '../../../shared/bankReconHtml.js';
import { SECTIONS, filterRows, totalsOf, kindFacets, detailFacets, periodOf, isTransfer } from '../../lib/statementRecon.js';

// the report's own stylesheet (scoped to .bank-recon) plus the few rules this page adds (the badges, the filter buttons)
const SHEET_CSS = `${BANK_RECON_CSS}
.sr-sheet{background:#fff;color:#222;padding:16px 18px 24px;border-radius:8px;border:1px solid #d7dbe0;min-height:300px}
.sr-sheet h2 .sub{font-size:12px;font-weight:400;color:#555;margin-right:10px}
.sr-sheet .badge{display:inline-block;font-size:.8em;border-radius:3px;padding:0 5px;margin-right:6px;vertical-align:middle;white-space:nowrap;font-weight:700}
.sr-sheet .badge.ok{background:#e6f4ea;color:#1e7e34;border:1px solid #b7dfc1}
.sr-sheet .badge.bad{background:#fdecea;color:#b00020;border:1px solid #f1998e}
.sr-sheet .hint{display:block;color:#666;font-size:11px}
.sr-sheet .type{color:#777;font-size:11px;margin-right:4px}
.sr-sheet .okbox{background:#e6f4ea;border:1px solid #b7dfc1;padding:8px 12px;margin:10px 0;border-radius:4px;display:flex;flex-wrap:wrap;gap:6px 16px;align-items:center}
.sr-sheet .todobox{display:flex;flex-wrap:wrap;gap:6px 16px;align-items:center}
.sr-sheet .todobox button,.sr-sheet .okbox button,.sr-sheet .filter button{padding:3px 10px;border:1px solid #888;background:#fff;color:#333;border-radius:4px;cursor:pointer;font:inherit;font-weight:700}
.sr-sheet th .hf{font-weight:700}
.sr-sheet td .chq button{font-size:13px;line-height:1;padding:0 2px}
.sr-sheet .count{color:#777;font-size:11px}
.sr-sheet .empty{padding:6px 2px}
`;

const useStyles = createUseStyles((theme) => ({
  list: { display: 'grid', gap: '0.6rem' },
  item: { display: 'flex', gap: '0.6rem 1rem', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' },
  itemMain: { display: 'flex', flexDirection: 'column', gap: '0.15rem', minWidth: 0, flex: '1 1 260px' },
  itemTitle: { fontWeight: 650 },
  sub: { color: theme.textSecondary, fontSize: '0.78rem', overflowWrap: 'anywhere' },
}));

const SEP = '|';
const setParam = (v) => (v ? v.split(SEP).filter(Boolean) : []);
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const fmtInt = (n) => Number(n || 0).toLocaleString('en-US');
// the report's money: 2 decimals, a minus sign, LTR
const fmtMoney = (n) => (n == null || n === '' || Number.isNaN(Number(n)) ? '' : Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const SECTION_NO = { onlyOurs: '1', onlyTheirs: '2', amountDiffers: '3', matched: '4' };

export default function StatementRecon() {
  const theme = useTheme();
  const c = useStyles(theme);
  const { t } = useT();
  const [sp, setSp] = useSearchParams();
  const request = /^\d+$/.test(sp.get('request') || '') ? sp.get('request') : null;
  if (!request) return <ReconList c={c} t={t} />;
  return <ReconPage t={t} sp={sp} setSp={setSp} request={request} />;
}

const countsLine = (t, k) => t('joya.sr.counts', { ours: k.ours ?? 0, theirs: k.theirs ?? 0, matched: k.matched ?? 0, onlyOurs: k.onlyOurs ?? 0, onlyTheirs: k.onlyTheirs ?? 0, amountDiffers: k.amountDiffers ?? 0 });

/** The last comparisons asked in the chat: one card each, a button opens the report of that question. */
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

/** One question's comparison as a report sheet: header, summary, the search box, the transfer check and the four sections. */
function ReconPage({ t, sp, setSp, request }) {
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
  const detailOptions = useMemo(() => detailFacets(allRows).map((f) => ({ value: f.name, count: f.count })), [allRows]);
  const span = useMemo(() => periodOf(allRows), [allRows]);
  const period = { from: co?.period?.from || span.from, to: co?.period?.to || span.to };
  const filtered = !!(q || kinds.size || details.size || from || to);
  const filters = { q, kinds, details, from, to };
  const shownCount = useMemo(() => filterRows(allRows, filters).length, [allRows, filters]); // eslint-disable-line react-hooks/exhaustive-deps
  const kindFilter = <span className="hf"><HeadFilter label={t('joya.sr.col.kind')} options={kindOptions} selected={kinds.size ? new Set([...kinds].map(kindLabel)) : null} onChange={(s) => set({ kinds: s ? [...s].map(kindOfLabel).join(SEP) : '' })} /></span>;
  const detailFilter = <span className="hf"><HeadFilter label={t('joya.sr.col.details')} options={detailOptions} selected={details.size ? details : null} onChange={(s) => set({ details: s ? [...s].join(SEP) : '' })} /></span>;
  const dateFilter = (label) => (
    <span className="hf">
      <DateHeadFilter
        label={label}
        value={{ from: from || period.from || '', to: to || period.to || '' }}
        presets={period.from && period.to ? [{ key: 'all', label: t('joya.sr.preset.all'), from: period.from, to: period.to }] : []}
        activeKey={!from && !to ? 'all' : null}
        isDefault={!from && !to}
        onChange={(w) => set({ from: w.from === period.from && w.to === period.to ? '' : w.from, to: w.from === period.from && w.to === period.to ? '' : w.to })}
      />
    </span>
  );
  const bal = co?.balance || null;
  const tot = co?.totals || {};
  const k = co?.counts || {};
  const money = (v, { strong = false } = {}) => <td className={`num${v != null && Number(v) < 0 ? ' neg' : ''}${strong ? ' strong' : ''}`}>{fmtMoney(v)}</td>;
  const sumLine = (label, value, { count, strong, cls } = {}) => (
    <tr className={cls || undefined}><td>{label}{count != null ? <> <span className="count">({fmtInt(count)} {t('joya.sr.lines')})</span></> : null}</td>{money(value, { strong })}</tr>
  );
  const paidCount = allRows.filter((x) => x.paid).length;
  return (
    <Page
      title={t('joya.sr.title')}
      back="/accounting/statement-recon"
      actions={companies.length > 1 ? (
        <Select value={co?.companyKey || ''} onChange={(e) => set({ company: e.target.value })} aria-label={t('joya.sr.company')}>
          {companies.map((x) => <option key={x.companyKey} value={x.companyKey}>{x.company}</option>)}
        </Select>
      ) : null}
    >
      <style>{SHEET_CSS}</style>
      {r.loading && !d ? <Loading /> : null}
      {r.error ? <ErrorBox error={r.error} /> : null}
      {d && !co ? <Empty>{t('joya.sr.notFound')}{d.notes?.length ? ` — ${d.notes.map((n) => `${n.company || ''}: ${n.note}`).join('; ')}` : ''}</Empty> : null}
      {co ? (
        <div className="bank-recon sr-sheet">
          <h1>{t('joya.sr.report.title')}</h1>
          <div className="meta">
            <span><b>{t('joya.sr.meta.company')}:</b> {co.company || ''}</span>
            <span><b>{t('joya.sr.meta.party')}:</b> {party} ({t(`joya.sr.${co.perspective}`)})</span>
            {co.account?.key ? <span><b>{t('joya.sr.meta.account')}:</b> {co.account.name || ''} ({co.account.key})</span> : null}
            <span><b>{t('joya.sr.meta.period')}:</b> {period.from ? fmtDay(period.from) : '—'} – {period.to ? fmtDay(period.to) : '—'}</span>
            <span><b>{t('joya.sr.meta.lines')}:</b> {countsLine(t, k).replace(/^[^:]*:\s*/, '')}</span>
            <span><b>{t('joya.sr.meta.asked')}:</b> {fmtWhen(d.request.createdAt)} {t('joya.sr.meta.by')} {d.request.username}</span>
            {co.bankWindow ? <span><b>{t('joya.sr.meta.bank')}:</b> {fmtDay(co.bankWindow.from)} – {fmtDay(co.bankWindow.to)}</span> : null}
          </div>
          <div className="sign">{t('joya.sr.sign', { debt: t(`joya.sr.debt.${co.perspective}`), days: d.params?.days || 45 })}</div>
          {co.warnings?.length ? <div className="notes"><b>{t('joya.sr.notes')}</b><ul>{co.warnings.map((w, i) => <li key={i}>{w.message || w.text || w.code || String(w)}</li>)}</ul></div> : null}
          <div className="notes" style={{ marginTop: 6 }}><b>{t('joya.sr.question')}:</b> <span dir="auto">{d.request.question}</span></div>

          <h2>{t('joya.sr.summary')}</h2>
          <TableWithTools title={`${t('joya.sr.summary')} – ${party}`}>
          <table className="summary">
            <thead><tr><th>{t('joya.sr.col.section')}</th><th className="num">{t('joya.sr.col.amount')}</th></tr></thead>
            <tbody>
              {sumLine(t('joya.sr.sum.theirs', { party }), bal?.theirs, { strong: true })}
              {sumLine(t('joya.sr.sum.ours'), bal?.ours, { strong: true })}
              {sumLine(t('joya.sr.sum.difference'), bal?.difference, { strong: true, cls: 'total' })}
              {sumLine(`${t('joya.sr.sum.onlyTheirs')} (${t('joya.sr.section.onlyTheirs', { party })})`, tot.onlyTheirs ? tot.onlyTheirs.charges - tot.onlyTheirs.payments : null, { count: k.onlyTheirs })}
              {sumLine(`${t('joya.sr.sum.onlyOurs')} (${t('joya.sr.section.onlyOurs', { party })})`, tot.onlyOurs ? tot.onlyOurs.payments - tot.onlyOurs.charges : null, { count: k.onlyOurs })}
              {k.amountDiffers ? sumLine(t('joya.sr.sum.amountDiffers'), totalsOf(sections.amountDiffers).difference, { count: k.amountDiffers }) : null}
              {sumLine(t('joya.sr.sum.explained'), bal?.explainedByDifferences, { strong: true, cls: 'total' })}
              {sumLine(t('joya.sr.sum.unexplained'), bal?.unexplained, { strong: true, cls: 'total' })}
            </tbody>
          </table>
          </TableWithTools>
          <TableWithTools title={t('joya.sr.summary')}>
          <table className="summary">
            <tbody>
              {sumLine(t('joya.sr.sum.matched'), tot.matched ? tot.matched.charges + tot.matched.payments : null, { count: k.matched })}
              <tr><td>{t('joya.sr.sum.paid')}</td><td className="num">{fmtInt(paidCount)}</td></tr>
              {co.transfers ? <tr><td>{t('joya.sr.sum.transfers')}</td><td className="num">{fmtInt(co.transfers.found)} / {fmtInt(co.transfers.total)}</td></tr> : null}
            </tbody>
          </table>
          </TableWithTools>

          <div className="br-find">
            <label htmlFor="srFind">{t('joya.sr.find')}</label>
            <input id="srFind" type="search" value={q} placeholder={t('joya.sr.findPh')} autoComplete="off" onChange={(e) => set({ q: e.target.value })} dir="auto" />
            <span className="br-find-count">{filtered ? t('joya.sr.findCount', { n: fmtInt(shownCount) }) : ''}</span>
            {filtered ? <button type="button" className="x" title={t('joya.sr.clear')} aria-label={t('joya.sr.clear')} onClick={() => set({ q: '', kinds: '', details: '', from: '', to: '' })}>✕</button> : null}
          </div>
          {co.transfers && co.transfers.total ? (
            <div className={co.transfers.missing ? 'todobox' : 'okbox'}>
              <b>{t('joya.sr.transfers', { found: fmtInt(co.transfers.found), total: fmtInt(co.transfers.total) })}</b>
              <span>{co.transfers.missing ? t('joya.sr.transfersMissing', { n: fmtInt(co.transfers.missing) }) : t('joya.sr.transfersAll')}</span>
              {co.transfers.missing ? <button type="button" onClick={() => set({ q: q === 'לא נמצא בבנק' ? '' : 'לא נמצא בבנק' })}>{t('joya.sr.showMissing')}</button> : null}
              {co.bankWindow ? <span className="rules">{t('joya.sr.bankWindow', { from: fmtDay(co.bankWindow.from), to: fmtDay(co.bankWindow.to) })}</span> : null}
            </div>
          ) : null}

          {SECTIONS.map((s) => (
            <Section
              key={s}
              t={t}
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
              money={money}
            />
          ))}
        </div>
      ) : null}
    </Page>
  );
}

/** One section of the report: an h2 with the arrow, the count and the sums; the bordered table with a total row. */
function Section({ t, name, party, rows, filters, filtered, open, onToggle, kindFilter, detailFilter, dateFilter, money }) {
  const shown = useMemo(() => filterRows(rows, filters), [rows, filters]);
  const tot = useMemo(() => totalsOf(shown), [shown]);
  const title = `${SECTION_NO[name]}. ${t(`joya.sr.section.${name}`, { party })}`;
  const kindText = (x) => t(`joya.sr.kind.${x.kind === 'charge' ? 'charge' : 'payment'}`);
  const day = (v) => <td className="num">{v ? fmtDay(v) : ''}</td>;
  const ref = (v) => <td className="num">{v || ''}</td>;
  // the details cell: the words of the line (our cheque lines read "שיק <number>", lib chequeNumberOf; on a pair our cheque follows their words), the ledger type, the 📷 of a scanned cheque, "נפרע" / "מאומת" from the bank lines,
  // "לא נמצא בבנק" for a claimed transfer without a bank line; the cheque's number and bank day when the line's own reference is not it
  const detailsCell = (x) => {
    const a = x.archiveCheque;
    const text = x.description || x.oursDescription || '';
    const chequeText = a ? `${t('joya.sr.cheque', { cheque: a.cheque, date: a.bankDate ? fmtDay(a.bankDate) : '—' })}${a.payee ? ` · ${a.payee}` : ''}${a.unsure ? ` (${t('joya.sr.chequeUnsure')})` : ''}` : '';
    const tip = [x.oursDescription && x.description && x.description !== x.oursDescription ? x.oursDescription : '', chequeText ? `${chequeText}${a.inBooks ? ` · ${t('joya.sr.chequeInBooks')}` : ''}` : ''].filter(Boolean).join(' · ');
    return (
      <td title={tip || undefined} data-f={text}>
        <span dir="auto">{text}</span>
        {x.type ? <span className="type">· {x.type}</span> : null}
        {x.oursCheque && x.oursDescription && text !== x.oursDescription && !text.includes(x.oursCheque) ? <span className="type">· {x.oursDescription}</span> : null}
        {a?.imageId ? <span className="chq"> <ChequeThumb row={a} icon /></span> : null}
        {x.bankMissing ? <span className="badge bad" title={t('joya.sr.bankMissingTip')}>✗ {t('joya.sr.bankMissing')}</span> : null}
        {x.paid && isTransfer(x) ? <span className="badge ok" title={t('joya.sr.verifiedTip', { date: fmtDay(x.paid.date) })}>✓ {t('joya.sr.verified', { date: fmtDay(x.paid.date) })}</span> : null}
        {x.paid && !isTransfer(x) ? <span className="badge ok" title={t(x.paid.source === 'archive' ? 'joya.sr.paidArchiveTip' : 'joya.sr.paidTip', { date: fmtDay(x.paid.date) })}>✓ {t('joya.sr.paid', { date: fmtDay(x.paid.date) })}</span> : null}
        {a && !a.byNumber ? <span className="hint">{chequeText}</span> : null}
      </td>
    );
  };
  const totalLabel = filtered && shown.length !== rows.length ? `${t('joya.sr.total')} ${t('joya.sr.section.countOf', { n: fmtInt(shown.length), all: fmtInt(rows.length) })}` : `${t('joya.sr.total')} ${fmtInt(rows.length)} ${t('joya.sr.lines')}`;
  const sums = <span>{t('joya.sr.charges')} {fmtMoney(tot.charges)} · {t('joya.sr.payments')} {fmtMoney(tot.payments)}</span>;
  let head;
  let body;
  let foot;
  if (name === 'amountDiffers') {
    head = <tr><th>{dateFilter(t('joya.sr.col.date'))}</th><th>{t('joya.sr.col.reference')}</th><th>{detailFilter}</th><th>{kindFilter}</th><th className="num">{t('joya.sr.col.theirsAmount')}</th><th className="num">{t('joya.sr.col.oursAmount')}</th><th className="num">{t('joya.sr.col.difference')}</th></tr>;
    body = shown.map((x) => <tr key={x.id}>{day(x.date)}{ref(x.reference || x.oursReference)}{detailsCell(x)}<td>{kindText(x)}</td>{money(x.theirsAmount)}{money(x.oursAmount)}{money(x.difference)}</tr>);
    foot = <tr className="total"><td colSpan={6}>{totalLabel}</td>{money(tot.difference)}</tr>;
  } else if (name === 'matched') {
    head = <tr><th>{dateFilter(t('joya.sr.col.theirsDate'))}</th><th>{t('joya.sr.col.oursDate')}</th><th>{t('joya.sr.col.reference')}</th><th>{detailFilter}</th><th>{kindFilter}</th><th className="num">{t('joya.sr.col.amount')}</th><th>{t('joya.sr.col.how')}</th></tr>;
    body = shown.map((x) => <tr key={x.id}>{day(x.date)}{day(x.oursDate)}{ref(x.reference || x.oursReference)}{detailsCell(x)}<td>{kindText(x)}</td>{money(x.amount)}<td>{t(`joya.sr.how.${x.how || 'other'}`)}</td></tr>);
    foot = <tr className="total"><td colSpan={4}>{totalLabel}</td><td>{sums}</td>{money(tot.net)}<td /></tr>;
  } else {
    head = <tr><th>{dateFilter(t('joya.sr.col.date'))}</th><th>{t('joya.sr.col.reference')}</th><th>{detailFilter}</th><th>{kindFilter}</th><th className="num">{t('joya.sr.col.amount')}</th></tr>;
    body = shown.map((x) => <tr key={x.id}>{day(x.date)}{ref(x.reference)}{detailsCell(x)}<td>{kindText(x)}</td>{money(x.amount)}</tr>);
    foot = <tr className="total"><td colSpan={3}>{totalLabel}</td><td>{sums}</td>{money(tot.net)}</tr>;
  }
  return (
    <>
      <h2 className={`tog${open ? '' : ' collapsed'}`} onClick={onToggle} role="button" tabIndex={0} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ' ? onToggle() : null)}>
        <span className="arrow">▾</span>{title}
        <span className="sub">{filtered ? t('joya.sr.section.countOf', { n: fmtInt(shown.length), all: fmtInt(rows.length) }) : t('joya.sr.section.count', { n: fmtInt(rows.length) })} · {name === 'amountDiffers' ? <>{t('joya.sr.col.difference')} {fmtMoney(tot.difference)}</> : sums}</span>
      </h2>
      {open ? (
        !rows.length ? <div className="empty">{t('joya.sr.section.empty')}</div> : !shown.length ? <div className="empty">{t('joya.sr.section.emptyFiltered')}</div> : (
          <TableWithTools title={title}>
            <table data-section={name}>
              <thead>{head}</thead>
              <tbody>{body}{foot}</tbody>
            </table>
          </TableWithTools>
        )
      ) : null}
    </>
  );
}
