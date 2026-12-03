// /invoices — the invoice archive in Drive (ארכיון חשבוניות, chain admin; owner 2026-12-03: "make sure the HQ has access
// to the invoices folder of Pastalina, understands the structure and is able to navigate"). The invoice agent files every
// invoice as <company> / <expense | income> / <supplier or customer> / <invoice number>.pdf; this page walks that tree:
// the companies → a company's suppliers or customers → the files of one party, each opened in the browser or downloaded
// through Joya (/api/joya/invoices/file/:id — the admin reads Drive with the agent's login, the user needs no Drive
// access). A search box looks through the whole archive by a name or an invoice number. The place in the tree is in the
// address (?company=&direction=&party=&q=), so the chat's buttons and links land on the right level. Read only.
import React, { useEffect, useMemo, useState } from 'react';
import { createUseStyles, useTheme } from 'react-jss';
import { useSearchParams } from 'react-router-dom';
import { api, qs } from '../api.js';
import { useT, Term } from '../i18n/index.js';
import { Page, Card, Badge, Input, Tabs, Btn, Loading, Empty, ErrorBox, Details, DataTable, useLoad, fmtILS, fmtDay } from '../ui.js';

const useStyles = createUseStyles((theme) => ({
  bar: { display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center', margin: '0.6rem 0' },
  search: { flex: 1, minWidth: 200 },
  crumbs: { display: 'flex', gap: '0.3rem', flexWrap: 'wrap', alignItems: 'center', fontSize: '0.84rem', margin: '0.3rem 0 0.6rem' },
  crumb: { background: 'none', border: 0, padding: '0.15rem 0.3rem', color: theme.primary, cursor: 'pointer', fontFamily: 'inherit', fontSize: 'inherit', borderRadius: 4, '&:hover': { background: 'rgba(255,255,255,0.06)' } },
  crumbOn: { color: theme.text, fontWeight: 650, cursor: 'default', '&:hover': { background: 'none' } },
  sep: { color: theme.textSecondary },
  name: { fontWeight: 650, overflowWrap: 'anywhere', lineHeight: 1.35 },
  meta: { display: 'flex', gap: '0.4rem', flexWrap: 'wrap', alignItems: 'center', fontSize: '0.78rem', color: theme.textSecondary, margin: '0.3rem 0 0' },
  dirs: { display: 'flex', gap: '0.6rem', flexWrap: 'wrap', marginTop: '0.4rem', fontSize: '0.82rem' },
  dirBox: { border: `1px solid ${theme.border}`, borderRadius: 8, padding: '0.35rem 0.6rem', minWidth: 120 },
  dirHead: { fontSize: '0.72rem', color: theme.textSecondary },
  count: { fontSize: '0.76rem', color: theme.textSecondary, margin: '0 0 0.5rem' },
  link: { fontSize: '0.78rem', color: theme.primary, border: `1px solid ${theme.border}`, borderRadius: 6, padding: '0.15rem 0.5rem', textDecoration: 'none', whiteSpace: 'nowrap', background: 'none', cursor: 'pointer', fontFamily: 'inherit' },
  links: { display: 'inline-flex', gap: '0.3rem', flexWrap: 'wrap' },
  more: { display: 'flex', justifyContent: 'center', margin: '0.8rem 0' },
  flag: { marginInlineStart: '0.3rem' },
  hint: { fontSize: '0.8rem', lineHeight: 1.6, color: theme.textSecondary, margin: 0, whiteSpace: 'pre-wrap' },
}));

const PAGE = 40;
const booksTone = (s) => (s === 'booked' ? 'ok' : s === 'pending' ? 'muted' : s ? 'warn' : 'muted');
const fileUrl = (id, download) => `/api/joya/invoices/file/${encodeURIComponent(id)}${download ? '?download=1' : ''}`;
const toCheck = (g) => (g.sameNumber || 0) + (g.notBooked || 0) + (g.unverified || 0);
const money = (g, t) => (g.totals && Object.keys(g.totals).some((c) => c !== 'ILS') ? Object.entries(g.totals).map(([c, v]) => (c === 'ILS' ? fmtILS(v) : `${Number(v).toLocaleString('en-US')} ${c}`)).join(' · ') : fmtILS(g.total));

function FileLinks({ id, driveUrl, classes: c, t }) {
  if (!id) return null;
  return (
    <span className={c.links}>
      <a className={c.link} href={fileUrl(id)} target="_blank" rel="noopener noreferrer">
        {t('joya.inv.open')}
      </a>
      <a className={c.link} href={fileUrl(id, true)} download>
        {t('joya.inv.download')}
      </a>
      {driveUrl ? (
        <a className={c.link} href={driveUrl} target="_blank" rel="noopener noreferrer">
          {t('joya.inv.drive')}
        </a>
      ) : null}
    </span>
  );
}

function CompanyCard({ x, classes: c, t, onOpen }) {
  const name = x.company || t('joya.inv.unmatched');
  const n = toCheck(x);
  return (
    <Card onClick={() => onOpen(x.company || '_unmatched')}>
      <div className={c.name} dir="auto">
        {name}
      </div>
      <div className={c.meta}>
        <span>{t('joya.inv.invoices', { n: x.invoices })}</span>
        {x.target === 'owner' ? <Badge tone="info">{t('joya.inv.target.owner')}</Badge> : null}
        {x.unmatched ? <span>{t('joya.inv.unmatchedNote')}</span> : null}
        {x.from ? <span>{t('joya.inv.period', { from: fmtDay(x.from), to: fmtDay(x.to) })}</span> : null}
        {x.lastFound ? (
          <span>
            {t('joya.inv.lastFound')} <Term>{x.lastFound}</Term>
          </span>
        ) : null}
        {n ? (
          <Badge tone="warn" title={t('joya.inv.toCheck.title')}>
            {t('joya.inv.toCheck', { n })}
          </Badge>
        ) : null}
      </div>
      <div className={c.dirs}>
        {['expense', 'income'].map((d) => (
          <div key={d} className={c.dirBox}>
            <div className={c.dirHead}>{t(`joya.inv.${d}`)}</div>
            <div>
              {t('joya.inv.invoices', { n: x[d].invoices })} · {t(d === 'expense' ? 'joya.inv.suppliers' : 'joya.inv.customers', { n: x[d].parties })}
            </div>
            <div>{money(x[d], t)}</div>
          </div>
        ))}
      </div>
    </Card>
  );
}

function PartyCard({ x, classes: c, t, onOpen }) {
  const n = toCheck(x);
  return (
    <Card onClick={() => onOpen(x.party)}>
      <div className={c.name} dir="auto">
        {x.party}
      </div>
      <div className={c.meta}>
        <span>{t('joya.inv.invoices', { n: x.invoices })}</span>
        <span>{money(x, t)}</span>
        {x.from ? <span>{t('joya.inv.period', { from: fmtDay(x.from), to: fmtDay(x.to) })}</span> : null}
        {x.partyTaxId ? <Term>{x.partyTaxId}</Term> : null}
        {n ? (
          <Badge tone="warn" title={t('joya.inv.toCheck.title')}>
            {t('joya.inv.toCheck', { n })}
          </Badge>
        ) : null}
      </div>
    </Card>
  );
}

export default function Invoices() {
  const theme = useTheme();
  const c = useStyles(theme);
  const { t, dir } = useT();
  const [sp, setSp] = useSearchParams();
  const company = sp.get('company') || '';
  const direction = sp.get('direction') || '';
  const party = sp.get('party') || '';
  const q = sp.get('q') || '';
  const [typed, setTyped] = useState(q);
  const [filter, setFilter] = useState('');
  const [shown, setShown] = useState(PAGE);
  const go = (next) => {
    const o = { company, direction, party, q, ...next };
    setSp(Object.fromEntries(Object.entries(o).filter(([, v]) => v)));
  };
  useEffect(() => {
    const id = setTimeout(() => {
      if (typed.trim() !== q) go({ q: typed.trim(), party: '' });
    }, 400);
    return () => clearTimeout(id);
  }, [typed]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setShown(PAGE), [company, direction, party, q]);
  useEffect(() => setFilter(''), [company, direction]);

  const level = party || q ? 'invoices' : company ? 'parties' : 'companies';
  const dirInView = level === 'parties' ? direction || 'expense' : direction;
  const { data, error, loading } = useLoad(() => api(`/invoices/archive${qs({ company: company || null, direction: level === 'companies' ? null : dirInView || null, party: party || null, q: q || null, limit: 500 })}`), [company, dirInView, party, q, level]);

  const parties = useMemo(() => {
    const list = data?.parties || [];
    const f = filter.trim().toLowerCase();
    return f ? list.filter((p) => String(p.party || '').toLowerCase().includes(f)) : list;
  }, [data, filter]);

  const rows = useMemo(() => {
    const list = (data?.rows || []).slice(0, shown);
    const wide = !party; // a search across the archive: say whose invoice each row is
    return list.map((x) => ({
      key: x.driveFileId || `${x.number}-${x.date}`,
      cells: [
        { node: <Term>{fmtDay(x.date)}</Term>, num: true },
        {
          node: (
            <>
              <Term>{x.number}</Term>
              {x.sameNumber ? (
                <span className={c.flag}>
                  <Badge tone="warn" title={t('joya.inv.sameNumber.title')}>
                    {t('joya.inv.sameNumber')}
                  </Badge>
                </span>
              ) : null}
            </>
          ),
        },
        ...(wide
          ? [
              { node: <span dir="auto">{x.party}</span> },
              { node: <span dir="auto">{x.company || t('joya.inv.unmatched')}</span>, title: t(`joya.inv.${x.direction}`) },
            ]
          : []),
        { node: x.currency && x.currency !== 'ILS' ? `${Number(x.total).toLocaleString('en-US')} ${x.currency}` : fmtILS(x.total), num: true },
        {
          node:
            x.pageCount && x.pageCount > 1 ? (
              <>
                <Term>{t('joya.inv.pagesOf', { pages: (x.pages || []).join(','), count: x.pageCount })}</Term>
                {x.pageCheck === 'unverified' ? (
                  <span className={c.flag}>
                    <Badge tone="warn" title={t('joya.inv.unverified.title')}>
                      {t('joya.inv.unverified')}
                    </Badge>
                  </span>
                ) : null}
              </>
            ) : (
              '—'
            ),
          title: x.pageCheck && x.pageCheck !== 'unverified' ? t(`joya.inv.check.${x.pageCheck}`) : undefined,
        },
        { node: <Badge tone={booksTone(x.books)}>{t(`joya.inv.books.${x.books || 'none'}`)}</Badge> },
        { node: x.foundLocal ? <Term>{x.foundLocal}</Term> : '—', num: true },
        { node: <FileLinks id={x.driveFileId} driveUrl={x.fileUrl} classes={c} t={t} /> },
      ],
    }));
  }, [data, shown, party, c, t]);

  const head = [
    t('joya.inv.col.date'),
    t('joya.inv.col.number'),
    ...(!party ? [t('joya.inv.col.party'), t('joya.inv.col.company')] : []),
    t('joya.inv.col.total'),
    t('joya.inv.col.pages'),
    t('joya.inv.col.books'),
    t('joya.inv.col.found'),
    t('joya.inv.col.file'),
  ];

  const crumb = (label, on, active) => (
    <button type="button" className={`${c.crumb} ${active ? c.crumbOn : ''}`} onClick={active ? undefined : on} dir="auto">
      {label}
    </button>
  );
  const crumbs = (
    <div className={c.crumbs}>
      {crumb(t('joya.inv.all'), () => { setTyped(''); go({ company: '', direction: '', party: '', q: '' }); }, level === 'companies')}
      {company ? (
        <>
          <span className={c.sep}>›</span>
          {crumb(company === '_unmatched' ? t('joya.inv.unmatched') : company, () => go({ party: '', q: '' }), level === 'parties')}
        </>
      ) : null}
      {party ? (
        <>
          <span className={c.sep}>›</span>
          <span className={c.sep}>{t(`joya.inv.${dirInView || 'expense'}`)}</span>
          <span className={c.sep}>›</span>
          {crumb(party, null, true)}
        </>
      ) : null}
      {q ? (
        <>
          <span className={c.sep}>›</span>
          {crumb(`"${q}"`, null, true)}
        </>
      ) : null}
    </div>
  );

  return (
    <Page title={t('joya.inv.title')} sub={t('joya.inv.sub')} sticky>
      <div className={c.bar}>
        <div className={c.search}>
          <Input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={t('joya.inv.search')} aria-label={t('joya.inv.search')} dir="auto" />
        </div>
        <a className={c.link} href="/invoices/tracking">
          {t('joya.it.link')}
        </a>
      </div>
      {crumbs}
      <ErrorBox error={error} />
      {loading && !data ? <Loading /> : null}
      {data?.errors?.length ? <p className={c.count}>{t('joya.inv.errors', { names: data.errors.map((e) => e.target).join(', ') })}</p> : null}

      {data && level === 'companies' ? (
        <>
          <p className={c.count}>{t('joya.inv.found', { n: data.total })}</p>
          {data.companies.map((x) => (
            <CompanyCard key={`${x.target}:${x.company}`} x={x} classes={c} t={t} onOpen={(co) => go({ company: co, direction: '', party: '', q: '' })} />
          ))}
          <Details summary={t('joya.inv.structure')}>
            <p className={c.hint}>{t('joya.inv.structureText')}</p>
          </Details>
        </>
      ) : null}

      {data && level === 'parties' ? (
        <>
          <Tabs tabs={[['expense', t('joya.inv.expense')], ['income', t('joya.inv.income')]]} value={dirInView} onChange={(d) => go({ direction: d })} />
          <div className={c.bar}>
            <div className={c.search}>
              <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={t('joya.inv.filterParties')} aria-label={t('joya.inv.filterParties')} dir="auto" />
            </div>
            <span className={c.count}>
              {t('joya.inv.parties', { n: parties.length })} · {t('joya.inv.invoices', { n: data.total })}
            </span>
          </div>
          {!parties.length ? <Empty>{t('joya.inv.noParties')}</Empty> : null}
          {parties.map((x) => (
            <PartyCard key={`${x.direction}|${x.party}`} x={x} classes={c} t={t} onOpen={(p) => go({ party: p, direction: dirInView })} />
          ))}
        </>
      ) : null}

      {data && level === 'invoices' ? (
        <>
          <p className={c.count}>{data.total > rows.length ? t('joya.inv.shownOf', { shown: rows.length, total: data.total }) : t('joya.inv.found', { n: data.total })}</p>
          {!rows.length ? <Empty>{t('joya.inv.noRows')}</Empty> : <DataTable dir={dir} head={head} rows={rows} tools={{ title: party || q }} />}
          {(data.rows || []).length > shown ? (
            <div className={c.more}>
              <Btn onClick={() => setShown((n) => n + PAGE)}>{t('joya.inv.more', { n: data.rows.length - shown })}</Btn>
            </div>
          ) : null}
        </>
      ) : null}
    </Page>
  );
}
