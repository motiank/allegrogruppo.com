// /accounting/bank-missing — "bank moves missing from our books" (owner 2026-12-25: "two boxes side by side: the right box
// holds every bank move without a match number — date, entity, card number, reference, sum, a checkbox on each line; a click
// on a line fills the left box with the book moves that are candidates for the reconciliation (same card, same reference or
// the book reference inside the bank one, the sum identical or ±5%, the date ±2 weeks); when the user is sure there is no
// candidate he ticks the line, and the ticked lines are exported as Hashavshevet moves to import — the automatic reconciliation
// matches them"). Chain admin only. Data: GET /api/joya/finance/bank-missing (the admin's Finance API /bank/missing — the
// report's open bank lines with their candidates, rules in shared/bankMissingMatch.js); export: POST
// /api/joya/finance/bank-missing/export → the file. Nothing is stored; the search and the filters work here.
import React, { useEffect, useMemo, useState } from 'react';
import { createUseStyles, useTheme } from 'react-jss';
import { useSearchParams } from 'react-router-dom';
import { api, qs } from '../api.js';
import { useT, Term } from '../i18n/index.js';
import { Page, Btn, Badge, Field, Input, Select, Loading, Empty, ErrorBox, useLoad, fmtDay } from '../ui.js';
import { ChequeThumb } from '../ChequeCards.js';

const useStyles = createUseStyles((theme) => ({
  picker: { display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: '0.6rem' },
  pickField: { width: 160 },
  wide: { width: 260 },
  hint: { fontSize: '0.78rem', color: theme.textSecondary, margin: '0.2rem 0 0.6rem', lineHeight: 1.5 },
  sums: { display: 'flex', gap: '0.5rem', flexWrap: 'wrap', margin: '0.4rem 0 0.6rem' },
  sum: { border: `1px solid ${theme.border}`, borderRadius: 8, padding: '0.3rem 0.6rem', minWidth: 120, fontSize: '0.8rem', cursor: 'pointer', background: theme.surface },
  sumOn: { borderColor: theme.primary },
  sumHead: { fontSize: '0.7rem', color: theme.textSecondary },
  sumVal: { fontWeight: 650 },
  bar: { display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center', margin: '0.4rem 0 0.6rem' },
  search: { flex: '1 1 240px', minWidth: 200 },
  // the two boxes: side by side on a wide screen (the bank box first = on the right in RTL), one under the other on a phone
  boxes: { display: 'grid', gridTemplateColumns: 'minmax(0, 1.15fr) minmax(0, 1fr)', gap: '0.7rem', alignItems: 'start', '@media (max-width: 900px)': { gridTemplateColumns: 'minmax(0, 1fr)' } },
  box: { border: `1px solid ${theme.border}`, borderRadius: 10, background: theme.surface, minWidth: 0, overflow: 'hidden' },
  boxHead: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', padding: '0.5rem 0.7rem', borderBottom: `1px solid ${theme.border}`, fontWeight: 600, fontSize: '0.9rem' },
  boxTools: { display: 'flex', gap: '0.3rem', flexWrap: 'wrap', fontWeight: 400 },
  boxBody: { padding: '0.2rem 0.4rem 0.5rem', maxHeight: 'calc(100vh - 330px)', minHeight: 240, overflowY: 'auto' },
  table: { width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem', tableLayout: 'auto', '& th': { textAlign: 'start', fontWeight: 600, color: theme.textSecondary, padding: '0.35rem 0.3rem', borderBottom: `1px solid ${theme.border}`, position: 'sticky', top: 0, background: theme.surface, zIndex: 1 }, '& td': { padding: '0.3rem 0.3rem', borderBottom: `1px solid ${theme.border}`, verticalAlign: 'top', overflowWrap: 'anywhere' } },
  row: { cursor: 'pointer', '&:hover td': { background: theme.background } },
  rowOn: { '& td': { background: `${theme.primary}22 !important` } },
  rowTicked: { '& td:first-child': { borderInlineStart: `3px solid ${theme.primary}` } },
  num: { whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' },
  neg: { color: '#f2a3a8' },
  pos: { color: '#3fb950' },
  entity: { fontWeight: 500 },
  small: { display: 'block', fontSize: '0.7rem', color: theme.textSecondary },
  cardCell: { whiteSpace: 'nowrap' },
  emp: { color: '#79a6ff' },
  guess: { color: '#79a6ff', opacity: 0.8 },
  cardInput: { width: 90, padding: '0.15rem 0.3rem', font: 'inherit', fontSize: '0.78rem', border: `1px solid ${theme.border}`, borderRadius: 6, background: theme.background, color: theme.text },
  why: { display: 'flex', gap: '0.2rem', flexWrap: 'wrap' },
  tag: { fontSize: '0.68rem', borderRadius: 4, padding: '0 0.3rem', border: `1px solid ${theme.border}`, color: theme.textSecondary, whiteSpace: 'nowrap' },
  tagOn: { borderColor: '#3fb950', color: '#3fb950' },
  exportBar: { display: 'flex', gap: '0.6rem', flexWrap: 'wrap', alignItems: 'center', border: `1px solid ${theme.border}`, borderRadius: 10, padding: '0.5rem 0.7rem', margin: '0.7rem 0', background: theme.surface, fontSize: '0.85rem' },
  warn: { color: '#d29922' },
  more: { display: 'flex', justifyContent: 'center', padding: '0.5rem' },
  checkbox: { width: 16, height: 16, cursor: 'pointer' },
  cand: { fontSize: '0.8rem' },
}));

const PAGE = 100;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const fmtMoney = (n) => (n == null || n === '' ? '—' : Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const norm = (s) => String(s ?? '').toLowerCase().replace(/["'.־\-\s]/g, '');
const refDigits = (v) => String(v ?? '').replace(/\D/g, '').replace(/^0+/, '');

/** The name shown for a bank line: the payee from the books / Priority / the cheque picture / the bank file, else the card's name, else the bank text. */
const entityOf = (x) => x.payee || x.counterName || null;

export default function BankMissing() {
  const theme = useTheme();
  const c = useStyles(theme);
  const { t, dir } = useT();
  const [sp, setSp] = useSearchParams();
  const accounts = useLoad(() => api('/finance/bank-recon/accounts'), []);
  const [company, setCompany] = useState(sp.get('company') || '');
  const [account, setAccount] = useState(sp.get('account') || '');
  const [from, setFrom] = useState(sp.get('from') || '');
  const [to, setTo] = useState(sp.get('to') || '');
  const [shown, setShown] = useState(null); // { company, account, from, to } of the data in the boxes
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('all'); // all | none | with | strong | noCard
  const [current, setCurrent] = useState(null); // the bank line whose candidates are shown
  const [ticked, setTicked] = useState(() => new Set());
  const [cards, setCards] = useState({}); // bankLineId → the card the user typed
  const [limit, setLimit] = useState(PAGE);
  const [format, setFormat] = useState('xlsx');
  const [exp, setExp] = useState({ busy: false, error: null, done: null });

  const companies = accounts.data?.companies || [];
  useEffect(() => {
    if (!accounts.data) return;
    const first = companies[0];
    if (!company && first) setCompany(first.code);
    const co = companies.find((x) => x.code === (company || first?.code));
    if (!account && co?.banks[0]) setAccount(co.banks[0].key);
    const today = accounts.data.today;
    if (!to && today) setTo(co?.banks[0]?.dataUpTo && co.banks[0].dataUpTo < today ? co.banks[0].dataUpTo : today);
    if (!from && today) setFrom(`${today.slice(0, 4)}-01-01`);
  }, [accounts.data]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (sp.get('account') && sp.get('from') && sp.get('to') && !shown) setShown({ company: sp.get('company'), account: sp.get('account'), from: sp.get('from'), to: sp.get('to') });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const banks = useMemo(() => companies.find((x) => x.code === company)?.banks || [], [companies, company]);
  const bank = banks.find((b) => b.key === account) || null;
  const ready = company && account && DAY.test(from) && DAY.test(to) && from <= to;
  const show = () => {
    const next = { company, account, from, to };
    setShown(next);
    setSp(next, { replace: true });
    setTicked(new Set());
    setCurrent(null);
    setLimit(PAGE);
    setExp({ busy: false, error: null, done: null });
  };

  const data = useLoad(() => (shown ? api(`/finance/bank-missing${qs(shown)}`) : Promise.resolve(null)), [shown]);
  const d = data.data;
  const rows = d?.bank || [];

  // the search and the candidate filter, in the browser
  const view = useMemo(() => {
    const needle = norm(q);
    const digits = refDigits(q);
    const amountQ = Number(String(q).replace(/[,\s₪]/g, ''));
    return rows.filter((x) => {
      if (filter === 'none' && x.candidateCount) return false;
      if (filter === 'with' && !x.candidateCount) return false;
      if (filter === 'strong' && !x.best?.strong) return false;
      if (filter === 'noCard' && x.counterAccount) return false;
      if (!needle) return true;
      if (norm(`${x.payee || ''} ${x.counterName || ''} ${x.details || ''} ${x.counterAccount || ''}`).includes(needle)) return true;
      if (digits && refDigits(x.reference).includes(digits)) return true;
      if (Number.isFinite(amountQ) && amountQ && Math.abs(Math.abs(x.amount) - Math.abs(amountQ)) < 0.005) return true;
      return false;
    });
  }, [rows, q, filter]);
  const shownRows = view.slice(0, limit);
  const currentRow = current != null ? rows.find((x) => x.bankLineId === current) || null : null;

  const toggle = (id) => setTicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const selectAll = () => setTicked((s) => { const n = new Set(s); for (const x of view) n.add(x.bankLineId); return n; });
  const clearAll = () => setTicked(new Set());
  const tickedRows = rows.filter((x) => ticked.has(x.bankLineId));
  const tickedSum = tickedRows.reduce((s, x) => s + Number(x.amount || 0), 0);
  const cardOf = (x) => (refDigits(cards[x.bankLineId]) ? String(cards[x.bankLineId]).trim() : x.counterAccount || null);
  const tickedNoCard = tickedRows.filter((x) => !cardOf(x)).length;

  // the export: POST → the file as a download; the admin lists the lines it left out in the X-Skipped header
  const doExport = async () => {
    if (!tickedRows.length || exp.busy) return;
    setExp({ busy: true, error: null, done: null });
    try {
      const body = { ...shown, ids: tickedRows.map((x) => x.bankLineId), cards: Object.fromEntries(tickedRows.filter((x) => refDigits(cards[x.bankLineId])).map((x) => [x.bankLineId, String(cards[x.bankLineId]).trim()])), format };
      const res = await fetch('/api/joya/finance/bank-missing/export', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        throw new Error(err?.error || `request failed (${res.status})`);
      }
      const blob = await res.blob();
      const cd = res.headers.get('content-disposition') || '';
      const m = cd.match(/filename\*=UTF-8''([^;]+)/i);
      const name = m ? decodeURIComponent(m[1]) : format === 'movein' ? 'movein.dat' : 'hashavshevet_bank_moves.xlsx';
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      let skipped = [];
      try { skipped = JSON.parse(decodeURIComponent(res.headers.get('x-skipped') || '[]')); } catch { skipped = []; }
      setExp({ busy: false, error: null, done: { n: tickedRows.length - skipped.length, skipped } });
    } catch (e) {
      setExp({ busy: false, error: e, done: null });
    }
  };

  const why = (m) => (
    <span className={c.why}>
      {m.why.map((w) => (
        <span key={w} className={`${c.tag} ${w === 'card' || w === 'reference' || w === 'reference_part' || w === 'amount' ? c.tagOn : ''}`}>
          {w === 'amount_close' ? t('joya.bm.why.amount_close', { pct: m.amount.pct }) : w === 'days' ? t('joya.bm.why.days', { n: Math.abs(m.days) }) : t(`joya.bm.why.${w}`)}
        </span>
      ))}
    </span>
  );
  const cardCell = (x) => {
    const typed = cards[x.bankLineId] ?? '';
    if (!x.counterAccount || x.counterSource === 'employee_guess') {
      return (
        <span className={c.cardCell} onClick={(e) => e.stopPropagation()}>
          <input className={c.cardInput} value={typed} placeholder={x.counterAccount || t('joya.bm.cardInput')} title={x.counterAccount ? `${t('joya.bm.cardGuess')}: ${x.counterName || ''} – ${x.counterBasis || ''}` : t('joya.bm.cardMissing')} onChange={(e) => setCards((s) => ({ ...s, [x.bankLineId]: e.target.value }))} />
          {x.counterAccount ? <span className={`${c.small} ${c.guess}`}>? {x.counterName}</span> : null}
        </span>
      );
    }
    return (
      <span className={`${c.cardCell} ${x.counterEmployee ? c.emp : ''}`} title={`${x.counterName || ''}${x.counterBasis ? ` – ${x.counterBasis}` : ''}`}>
        <Term>{x.counterAccount}</Term>
        <span className={`${c.small} ${x.counterEmployee ? c.emp : ''}`}>{x.counterEmployee ? t('joya.bm.employeesCard') : x.counterName}</span>
      </span>
    );
  };
  const amountCell = (n) => <span className={`${c.num} ${n < 0 ? c.neg : c.pos}`}><Term>{fmtMoney(n)}</Term></span>;
  const s = d?.summary;
  const sumBox = (key, label, val, on, hint = null) => (
    <div key={key} className={`${c.sum} ${filter === on ? c.sumOn : ''}`} onClick={() => setFilter(filter === on ? 'all' : on)} role="button">
      <div className={c.sumHead}>{label}</div>
      <div className={c.sumVal}>{val}</div>
      {hint ? <div className={c.sumHead}>{hint}</div> : null}
    </div>
  );

  return (
    <Page title={t('joya.bm.title')} sub={t('joya.bm.sub')}>
      {accounts.loading && <Loading />}
      {accounts.error && <ErrorBox error={accounts.error} />}
      {accounts.data && !accounts.data.available && <ErrorBox error={{ message: accounts.data.reason || t('joya.bm.noBooks') }} />}
      {companies.length > 0 && (
        <div className={c.picker}>
          {companies.length > 1 && (
            <Field label={t('joya.company')}>
              <Select className={c.pickField} value={company} onChange={(e) => { setCompany(e.target.value); setAccount(companies.find((x) => x.code === e.target.value)?.banks[0]?.key || ''); }}>
                {companies.map((x) => <option key={x.code} value={x.code}>{x.name || x.code}</option>)}
              </Select>
            </Field>
          )}
          <Field label={t('joya.bm.account')}>
            <Select className={c.wide} value={account} onChange={(e) => setAccount(e.target.value)}>
              {banks.map((b) => <option key={b.key} value={b.key}>{b.name} ({b.key})</option>)}
            </Select>
          </Field>
          <Field label={t('joya.bm.from')}><Input className={c.pickField} type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label={t('joya.bm.to')}><Input className={c.pickField} type="date" value={to} max={bank?.dataUpTo || undefined} onChange={(e) => setTo(e.target.value)} /></Field>
          <Btn kind="primary" disabled={!ready} onClick={show}>{t('joya.bm.show')}</Btn>
        </div>
      )}
      <p className={c.hint}>
        {bank ? `${t('joya.bm.range', { from: fmtDay(bank.from), to: fmtDay(bank.dataUpTo), n: bank.lines })} · ` : ''}
        {t('joya.bm.rule', { pct: d?.rules?.amountPct ?? 5, days: d?.rules?.days ?? 14 })}
      </p>
      {!shown ? <p className={c.hint}>{t('joya.bm.pick')}</p> : null}
      {data.loading && <Loading />}
      {data.error && <ErrorBox error={data.error} />}
      {d && (
        <>
          <div className={c.sums}>
            {sumBox('bank', t('joya.bm.sum.bank'), <>{s.bank} · <Term>{fmtMoney(s.bankTotal)}</Term></>, 'all')}
            {sumBox('strong', t('joya.bm.sum.strong'), s.strong, 'strong')}
            {sumBox('weak', t('joya.bm.sum.weak'), s.weak, 'with')}
            {sumBox('none', t('joya.bm.sum.none'), s.none, 'none')}
            {sumBox('noCard', t('joya.bm.sum.noCard'), s.noCard, 'noCard')}
            <div className={c.sum} style={{ cursor: 'default' }}>
              <div className={c.sumHead}>{t('joya.bm.sum.book')}</div>
              <div className={c.sumVal}>{s.book}</div>
              <div className={c.sumHead}>{t('joya.bm.sum.bookHint', { book: s.bookOpen, cheques: s.chequesOpen })}</div>
            </div>
          </div>
          {s.olderLeftOut || s.noiseLeftOut ? <p className={c.hint}>{t('joya.bm.leftOut', { older: s.olderLeftOut, noise: s.noiseLeftOut })}</p> : null}
          <div className={c.bar}>
            <div className={c.search}><Input value={q} onChange={(e) => { setQ(e.target.value); setLimit(PAGE); }} placeholder={t('joya.bm.search')} aria-label={t('joya.bm.search')} dir="auto" /></div>
            <Select value={filter} onChange={(e) => { setFilter(e.target.value); setLimit(PAGE); }}>
              {['all', 'none', 'with', 'strong', 'noCard'].map((k) => <option key={k} value={k}>{t(`joya.bm.filter.${k}`)}</option>)}
            </Select>
            <span className={c.hint} style={{ margin: 0 }}>{t('joya.bm.shownOf', { shown: shownRows.length, total: view.length })}</span>
          </div>

          <div className={c.boxes} dir={dir}>
            <section className={c.box} aria-label={t('joya.bm.bankBox')}>
              <div className={c.boxHead}>
                <span>{t('joya.bm.bankBox')} <Badge tone="warn">{view.length}</Badge></span>
                <span className={c.boxTools}>
                  <Btn small onClick={selectAll}>{t('joya.bm.selectAll')}</Btn>
                  <Btn small onClick={clearAll} disabled={!ticked.size}>{t('joya.bm.clearAll')}</Btn>
                </span>
              </div>
              <div className={c.boxBody}>
                {!view.length ? <Empty>{t('joya.bm.noCandidates').split('.')[0]}</Empty> : (
                  <table className={c.table}>
                    <thead>
                      <tr>
                        <th />
                        <th>{t('joya.bm.col.date')}</th>
                        <th>{t('joya.bm.col.entity')}</th>
                        <th>{t('joya.bm.col.card')}</th>
                        <th>{t('joya.bm.col.reference')}</th>
                        <th>{t('joya.bm.col.amount')}</th>
                        <th>{t('joya.bm.col.candidates')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {shownRows.map((x) => (
                        <tr key={x.bankLineId} className={`${c.row} ${current === x.bankLineId ? c.rowOn : ''} ${ticked.has(x.bankLineId) ? c.rowTicked : ''}`} onClick={() => setCurrent(x.bankLineId)}>
                          <td onClick={(e) => e.stopPropagation()}><input type="checkbox" className={c.checkbox} checked={ticked.has(x.bankLineId)} onChange={() => toggle(x.bankLineId)} aria-label={`${fmtDay(x.date)} ${fmtMoney(x.amount)}`} /></td>
                          <td className={c.num}><Term>{fmtDay(x.date)}</Term></td>
                          <td>
                            <span className={c.entity} dir="auto">{entityOf(x) || <span className={c.small}>{t('joya.bm.noEntity')}</span>}</span>
                            <span className={c.small} dir="auto">{x.details}{x.imageId ? <> <ChequeThumb row={x} icon /></> : null}</span>
                          </td>
                          <td>{cardCell(x)}</td>
                          <td className={c.num}><Term>{x.reference || '—'}</Term></td>
                          <td>{amountCell(x.amount)}</td>
                          <td>{x.candidateCount ? <Badge tone={x.best?.strong ? 'ok' : 'info'}>{x.candidateCount}</Badge> : <Badge tone="muted">0</Badge>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                {view.length > limit ? <div className={c.more}><Btn small onClick={() => setLimit((n) => n + PAGE)}>{t('joya.bm.more', { n: view.length - limit })}</Btn></div> : null}
              </div>
            </section>

            <section className={c.box} aria-label={t('joya.bm.bookBox')}>
              <div className={c.boxHead}>
                <span>{currentRow ? t('joya.bm.bookBoxFor', { date: fmtDay(currentRow.date), amount: fmtMoney(currentRow.amount) }) : t('joya.bm.bookBox')}</span>
                {currentRow ? <Btn small onClick={() => toggle(currentRow.bankLineId)}>{ticked.has(currentRow.bankLineId) ? '☑' : '☐'} {t('joya.bm.export').split(' ')[0]}</Btn> : null}
              </div>
              <div className={c.boxBody}>
                {!currentRow ? <Empty>{t('joya.bm.pickLine')}</Empty> : !currentRow.candidates.length ? <Empty>{t('joya.bm.noCandidates')}</Empty> : (
                  <>
                    <p className={c.hint}>{t('joya.bm.candidatesHint', { n: currentRow.candidates.length })}</p>
                    <table className={`${c.table} ${c.cand}`}>
                      <thead>
                        <tr>
                          <th>{t('joya.bm.col.date')}</th>
                          <th>{t('joya.bm.col.description')}</th>
                          <th>{t('joya.bm.col.card')}</th>
                          <th>{t('joya.bm.col.reference')}</th>
                          <th>{t('joya.bm.col.amount')}</th>
                          <th>{t('joya.bm.col.why')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {currentRow.candidates.map((y) => (
                          <tr key={y.lineId}>
                            <td className={c.num}><Term>{fmtDay(y.date)}</Term></td>
                            <td>
                              <span dir="auto">{y.kind === 'cheque' ? t('joya.bm.cheque', { no: y.chequeNo }) : y.description || '—'}</span>
                              <span className={c.small} dir="auto">{y.counterName}{y.posted === false ? ` · ${t('joya.bm.unposted')}` : ''}{y.transId ? ` · #${y.transId}` : ''}</span>
                            </td>
                            <td className={`${c.num} ${y.counterEmployee ? c.emp : ''}`}><Term>{y.counterAccount || '—'}</Term></td>
                            <td className={c.num}><Term>{y.reference || '—'}</Term>{y.reference2 ? <span className={c.small}><Term>{y.reference2}</Term></span> : null}</td>
                            <td>{amountCell(y.amount)}</td>
                            <td>{why(y.match)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </>
                )}
              </div>
            </section>
          </div>

          <div className={c.exportBar}>
            <span>{t('joya.bm.selected', { n: ticked.size, amount: fmtMoney(tickedSum) })}</span>
            {tickedNoCard ? <span className={c.warn}>{t('joya.bm.selectedNoCard', { n: tickedNoCard })}</span> : null}
            <Field label={t('joya.bm.format')}>
              <Select value={format} onChange={(e) => setFormat(e.target.value)}>
                <option value="xlsx">{t('joya.bm.format.xlsx')}</option>
                <option value="movein">{t('joya.bm.format.movein')}</option>
              </Select>
            </Field>
            <Btn kind="primary" disabled={!ticked.size || exp.busy || ticked.size === tickedNoCard} onClick={doExport}>{exp.busy ? t('joya.bm.exporting') : t('joya.bm.export')}</Btn>
            {format === 'movein' ? <span className={c.hint} style={{ margin: 0 }}>{t('joya.bm.moveinHint')}</span> : null}
          </div>
          {exp.error ? <ErrorBox error={exp.error} /> : null}
          {exp.done ? (
            <p className={c.hint}>
              {t('joya.bm.exportDone', { n: exp.done.n })}
              {exp.done.skipped?.length ? <> {t('joya.bm.exportSkipped', { n: exp.done.skipped.length, why: exp.done.skipped.map((k) => `${k.bankLineId}: ${k.reason}`).join('; ') })}</> : null}
            </p>
          ) : null}
        </>
      )}
    </Page>
  );
}
