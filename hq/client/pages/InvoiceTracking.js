// /invoices/tracking — supplier invoice tracking (מעקב חשבוניות ספקים, chain admin; owner 2026-12-03: "matched table: on the
// right side how the invoices appear on the Drive — number, מס' הקצאה, date and sum; on the left side how they appear in
// the books, same fields, the number from reference 2; the match: first the allocation number, then the number (at least
// the 3 last digits) and the date and the sum; below, the unmatched"). One company and one period; the data comes whole
// from GET /api/joya/invoices/tracking (the admin's Finance API /invoices/tracking, shared/invoiceTracking.js) and the
// search box filters it here. In a right-to-left table the first columns sit on the right, so the Drive columns come
// first and the books' columns after them. Read only.
import React, { useMemo, useState } from 'react';
import { createUseStyles, useTheme } from 'react-jss';
import { useSearchParams } from 'react-router-dom';
import { api, qs } from '../api.js';
import { useT, Term } from '../i18n/index.js';
import { Page, Badge, Input, Select, Btn, Loading, Empty, ErrorBox, DataTable, useLoad, fmtILS, fmtDay } from '../ui.js';
import { filterTracking } from '../../../shared/invoiceTracking.js';

const useStyles = createUseStyles((theme) => ({
  bar: { display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center', margin: '0.6rem 0' },
  search: { flex: 1, minWidth: 220 },
  dates: { display: 'flex', gap: '0.4rem', alignItems: 'center', flexWrap: 'wrap', fontSize: '0.82rem', color: theme.textSecondary },
  date: { width: 150 },
  sums: { display: 'flex', gap: '0.6rem', flexWrap: 'wrap', margin: '0.4rem 0 0.8rem' },
  sum: { border: `1px solid ${theme.border}`, borderRadius: 8, padding: '0.35rem 0.6rem', minWidth: 140, fontSize: '0.82rem' },
  sumHead: { fontSize: '0.72rem', color: theme.textSecondary },
  sumVal: { fontWeight: 650 },
  h2: { fontSize: '1rem', margin: '1.2rem 0 0.4rem' },
  side: { fontSize: '0.7rem', color: theme.textSecondary, display: 'block' },
  drive: { borderInlineStart: `3px solid ${theme.primary}`, paddingInlineStart: '0.3rem' },
  books: { borderInlineStart: `3px solid ${theme.border}`, paddingInlineStart: '0.3rem' },
  link: { fontSize: '0.78rem', color: theme.primary, border: `1px solid ${theme.border}`, borderRadius: 6, padding: '0.15rem 0.5rem', textDecoration: 'none', whiteSpace: 'nowrap' },
  more: { display: 'flex', justifyContent: 'center', margin: '0.6rem 0' },
  hint: { fontSize: '0.8rem', color: theme.textSecondary, margin: '0.2rem 0 0.6rem', lineHeight: 1.5 },
}));

const PAGE = 50;
const fileUrl = (id) => `/api/joya/invoices/file/${encodeURIComponent(id)}`;
const money = (x) => (x.currency && x.currency !== 'ILS' ? `${Number(x.total).toLocaleString('en-US')} ${x.currency}` : fmtILS(x.total));
const dash = (v) => (v == null || v === '' ? '—' : <Term>{v}</Term>);

export default function InvoiceTracking() {
  const theme = useTheme();
  const c = useStyles(theme);
  const { t, dir } = useT();
  const [sp, setSp] = useSearchParams();
  const company = sp.get('company') || '';
  const from = sp.get('from') || '';
  const to = sp.get('to') || '';
  const q = sp.get('q') || '';
  const [typed, setTyped] = useState(q);
  const [shownM, setShownM] = useState(PAGE);
  const [shownD, setShownD] = useState(PAGE);
  const [shownB, setShownB] = useState(PAGE);
  const go = (next) => {
    const o = { company, from, to, q, ...next };
    setSp(Object.fromEntries(Object.entries(o).filter(([, v]) => v)));
  };
  const { data, error, loading } = useLoad(() => api(`/invoices/tracking${qs({ company: company || null, from: from || null, to: to || null })}`), [company, from, to]);

  // the search box filters the lists here (a name, an invoice number or an allocation number)
  const view = useMemo(() => (data?.available ? filterTracking({ matched: data.matched, driveOnly: data.driveOnly, booksOnly: data.booksOnly }, typed) : null), [data, typed]);
  const sum = (xs, pick) => xs.reduce((s, x) => s + (Number(pick(x)) || 0), 0);

  const fileCell = (x) => ({
    node: x.driveFileId ? (
      <a className={c.link} href={fileUrl(x.driveFileId)} target="_blank" rel="noopener noreferrer">
        {t('joya.it.open')}
      </a>
    ) : (
      '—'
    ),
  });
  const headDrive = ['number', 'alloc', 'date', 'total'].map((k) => ({ node: <span className={c.drive}><span className={c.side}>{t('joya.it.side.drive')}</span>{t(`joya.it.col.${k}`)}</span> }));
  const headBooks = ['number2', 'alloc', 'date', 'total'].map((k) => ({ node: <span className={c.books}><span className={c.side}>{t('joya.it.side.books')}</span>{t(`joya.it.col.${k}`)}</span> }));

  const matchedRows = (view?.matched || []).slice(0, shownM).map((m) => ({
    key: `${m.drive.driveFileId || m.drive.number}|${m.books.year}:${m.books.transId}`,
    cells: [
      { node: dash(m.drive.number) },
      { node: dash(m.drive.allocationNumber) },
      { node: <Term>{fmtDay(m.drive.date)}</Term>, num: true },
      { node: money(m.drive), num: true },
      { node: dash(m.books.number), title: m.books.reference2 ? undefined : t('joya.it.fromRef1') },
      { node: dash(m.books.allocationNumber) },
      { node: <Term>{fmtDay(m.books.date)}</Term>, num: true },
      { node: fmtILS(m.books.total), num: true },
      { node: <span dir="auto">{m.books.supplier || m.drive.party}</span> },
      { node: <Badge tone={m.how === 'allocation' ? 'ok' : 'info'} title={t(`joya.it.how.${m.how}.title`)}>{t(`joya.it.how.${m.how}`)}</Badge> },
      fileCell(m.drive),
    ],
  }));
  const matchedFoot = view?.matched?.length
    ? { cells: [{ node: t('joya.it.total') }, { node: '' }, { node: '' }, { node: fmtILS(sum(view.matched, (m) => m.drive.total)), num: true }, { node: '' }, { node: '' }, { node: '' }, { node: fmtILS(sum(view.matched, (m) => m.books.total)), num: true }, { node: '' }, { node: '' }, { node: '' }] }
    : null;

  const driveRows = (view?.driveOnly || []).slice(0, shownD).map((x) => ({
    key: x.driveFileId || `${x.number}|${x.date}`,
    cells: [{ node: dash(x.number) }, { node: dash(x.allocationNumber) }, { node: <Term>{fmtDay(x.date)}</Term>, num: true }, { node: money(x), num: true }, { node: <span dir="auto">{x.party}</span> }, fileCell(x)],
  }));
  const booksRows = (view?.booksOnly || []).slice(0, shownB).map((x) => ({
    key: `${x.year}:${x.transId}`,
    cells: [
      { node: dash(x.number), title: x.reference2 ? undefined : t('joya.it.fromRef1') },
      { node: dash(x.allocationNumber) },
      { node: <Term>{fmtDay(x.date)}</Term>, num: true },
      { node: fmtILS(x.total), num: true },
      { node: <span dir="auto">{x.supplier}</span> },
      { node: <Term>{`${x.transId}${x.posted ? '' : ` · ${t('joya.it.unposted')}`}`}</Term> },
    ],
  }));
  const foot = (xs, n) => (xs.length ? { cells: [{ node: t('joya.it.total') }, { node: '' }, { node: '' }, { node: fmtILS(sum(xs, (x) => x.total)), num: true }, ...Array.from({ length: n - 4 }, () => ({ node: '' }))] } : null);
  const more = (list, shown, set) =>
    list.length > shown ? (
      <div className={c.more}>
        <Btn onClick={() => set((v) => v + PAGE)}>{t('joya.it.more', { n: list.length - shown })}</Btn>
      </div>
    ) : null;

  const s = data?.summary;
  return (
    <Page
      title={t('joya.it.title')}
      sub={data ? t('joya.it.sub', { company: data.company?.label || '', from: fmtDay(data.from), to: fmtDay(data.to) }) : null}
      sticky
      actions={
        data?.companies?.length > 1 ? (
          <Select value={data.company?.key || ''} onChange={(e) => go({ company: e.target.value })} aria-label={t('joya.it.company')}>
            {data.companies.map((x) => (
              <option key={x.key} value={x.key}>
                {x.label}
              </option>
            ))}
          </Select>
        ) : null
      }
    >
      <div className={c.bar}>
        <div className={c.search}>
          <Input value={typed} onChange={(e) => setTyped(e.target.value)} onBlur={() => typed.trim() !== q && go({ q: typed.trim() })} placeholder={t('joya.it.search')} aria-label={t('joya.it.search')} dir="auto" />
        </div>
        <div className={c.dates}>
          <span>{t('joya.it.from')}</span>
          <Input className={c.date} type="date" value={from || data?.from || ''} onChange={(e) => go({ from: e.target.value })} aria-label={t('joya.it.from')} />
          <span>{t('joya.it.to')}</span>
          <Input className={c.date} type="date" value={to || data?.to || ''} onChange={(e) => go({ to: e.target.value })} aria-label={t('joya.it.to')} />
        </div>
      </div>
      <p className={c.hint}>{t('joya.it.rule')}</p>
      <ErrorBox error={error} />
      {loading && !data ? <Loading /> : null}
      {data && !data.available ? <Empty>{data.reason}</Empty> : null}

      {data?.available && s ? (
        <div className={c.sums}>
          <div className={c.sum}>
            <div className={c.sumHead}>{t('joya.it.sum.matched')}</div>
            <div className={c.sumVal}>
              {s.matched.count} · {fmtILS(s.matched.total)}
            </div>
            <div className={c.sumHead}>{t('joya.it.sum.byHow', { allocation: s.matched.byHow.allocation, number: s.matched.byHow.number })}</div>
          </div>
          <div className={c.sum}>
            <div className={c.sumHead}>{t('joya.it.sum.driveOnly')}</div>
            <div className={c.sumVal}>
              {s.driveOnly.count} · {fmtILS(s.driveOnly.total)}
            </div>
            <div className={c.sumHead}>{t('joya.it.sum.drive', { n: s.drive.invoices })}</div>
          </div>
          <div className={c.sum}>
            <div className={c.sumHead}>{t('joya.it.sum.booksOnly')}</div>
            <div className={c.sumVal}>
              {s.booksOnly.count} · {fmtILS(s.booksOnly.total)}
            </div>
            <div className={c.sumHead}>{t('joya.it.sum.books', { n: s.books.entries })}</div>
          </div>
          {data.booksUpTo ? (
            <div className={c.sum}>
              <div className={c.sumHead}>{t('joya.it.booksUpTo')}</div>
              <div className={c.sumVal}>
                <Term>{fmtDay(data.booksUpTo)}</Term>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {view ? (
        <>
          <h2 className={c.h2}>
            {t('joya.it.matched')} <Badge>{view.matched.length}</Badge>
          </h2>
          {!view.matched.length ? <Empty>{t('joya.it.none')}</Empty> : <DataTable dir={dir} head={[...headDrive, ...headBooks, t('joya.it.col.supplier'), t('joya.it.col.how'), t('joya.it.col.file')]} rows={matchedRows} foot={matchedFoot} tools={{ title: t('joya.it.matched') }} />}
          {more(view.matched, shownM, setShownM)}

          <h2 className={c.h2}>
            {t('joya.it.driveOnly')} <Badge tone="warn">{view.driveOnly.length}</Badge>
          </h2>
          {!view.driveOnly.length ? <Empty>{t('joya.it.none')}</Empty> : <DataTable dir={dir} head={[t('joya.it.col.number'), t('joya.it.col.alloc'), t('joya.it.col.date'), t('joya.it.col.total'), t('joya.it.col.supplier'), t('joya.it.col.file')]} rows={driveRows} foot={foot(view.driveOnly, 6)} tools={{ title: t('joya.it.driveOnly') }} />}
          {more(view.driveOnly, shownD, setShownD)}

          <h2 className={c.h2}>
            {t('joya.it.booksOnly')} <Badge tone="muted">{view.booksOnly.length}</Badge>
          </h2>
          {!view.booksOnly.length ? <Empty>{t('joya.it.none')}</Empty> : <DataTable dir={dir} head={[t('joya.it.col.number2'), t('joya.it.col.alloc'), t('joya.it.col.date'), t('joya.it.col.total'), t('joya.it.col.supplier'), t('joya.it.col.entry')]} rows={booksRows} foot={foot(view.booksOnly, 6)} tools={{ title: t('joya.it.booksOnly') }} />}
          {more(view.booksOnly, shownB, setShownB)}
        </>
      ) : null}
    </Page>
  );
}
