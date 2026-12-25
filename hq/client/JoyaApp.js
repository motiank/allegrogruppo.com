// Joya Headquarter — the app shell (its own service, hq/).
// Shell: a top bar (menu, title, location picker), the demo-data banner, and the
// routes of the four main areas plus the headquarters functions.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createUseStyles, useTheme } from 'react-jss';
import { Routes, Route, Navigate, useNavigate, useLocation } from 'react-router-dom';
import { useT } from './i18n/index.js';
import { JoyaProvider, useJoya, companyOf } from './context.js';
import { Loading, ErrorBox, DemoBanner, ShellDemoContext } from './ui.js';
import Overview from './pages/Overview.js';
import Workspace from './pages/Workspace.js';
import Orders from './pages/Orders.js';
import OrderList from './pages/OrderList.js';
import Shortages from './pages/Shortages.js';
import Learned from './pages/Learned.js';
import Staffing from './pages/Staffing.js';
import StaffPlan from './pages/StaffPlan.js';
import Rules from './pages/Rules.js';
import Labor from './pages/Labor.js';
import Payroll from './pages/Payroll.js';
import Sales from './pages/Sales.js';
import Ask from './pages/Ask.js';
import Data from './pages/Data.js';
import Settings from './pages/Settings.js';
import Menu from './pages/Menu.js';
import Employees from './pages/Employees.js';
import Area, { AREAS } from './pages/Area.js';
import BankRecon from './pages/BankRecon.js';
import BankMissing from './pages/BankMissing.js';
import System from './pages/System.js';
import UpdateDialog from './UpdateDialog.js';
import Payments from './pages/Payments.js';
import Cheques from './pages/Cheques.js';
import BankLines from './pages/BankLines.js';
import StatementRecon from './pages/StatementRecon.js';
import Legal, { LegalCase } from './pages/Legal.js';
import Invoices from './pages/Invoices.js';
import InvoiceTracking from './pages/InvoiceTracking.js';

// The one picker: '' = all (admin), 'co:<key>' = all restaurants of a company (admin), else a restaurant id.
// With one company its line means "all" ('').
const pickValue = (j) => (j.locationId != null ? j.locationId : j.companyKey != null && j.companies.length > 1 ? `co:${j.companyKey}` : '');
function pick(j, v) {
  if (v.startsWith('co:')) return j.setCompanyKey(v.slice(3));
  if (!v) return j.setCompanyKey(null);
  // a restaurant brings its company with it, so the chosen company always matches it
  j.setCompanyKey(companyOf(j.locations.find((l) => l.id === v)));
  j.setLocationId(v);
}

const useStyles = createUseStyles((theme) => ({
  // three columns: menu + brand | the section's name, in the middle | the picker
  bar: { position: 'sticky', top: 0, zIndex: 20, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto minmax(0, 1fr)', alignItems: 'center', gap: '0.5rem', padding: '0.45rem 0.6rem', borderBottom: `1px solid ${theme.border}`, background: theme.surface },
  barStart: { display: 'flex', alignItems: 'center', gap: '0.5rem', minWidth: 0 },
  section: { margin: 0, fontSize: '0.98rem', fontWeight: 700, whiteSpace: 'nowrap', textAlign: 'center' },
  iconBtn: { flexShrink: 0, background: 'none', border: `1px solid ${theme.border}`, borderRadius: 6, color: theme.text, padding: '0.3rem 0.6rem', fontSize: '1.05rem', lineHeight: 1, cursor: 'pointer', fontFamily: 'inherit' },
  logo: { flex: 'none', height: 26, width: 'auto', display: 'block' },
  brand: { flex: 1, minWidth: 0, fontSize: '0.92rem', fontWeight: 700, letterSpacing: '0.01em', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
  brandSub: { fontWeight: 400, color: theme.textSecondary, fontSize: '0.75rem', marginInlineStart: '0.4rem', '@media (max-width: 480px)': { display: 'none' } },
  pick: { display: 'flex', justifyContent: 'flex-end', gap: '0.3rem', minWidth: 0 },
  loc: { minWidth: 0, maxWidth: '100%', padding: '0.3rem 0.4rem', border: `1px solid ${theme.border}`, borderRadius: 6, background: theme.background, color: theme.text, fontSize: '0.8rem', fontFamily: 'inherit' },
  backdrop: { position: 'fixed', inset: 0, zIndex: 30, background: 'rgba(0,0,0,0.35)' },
  drawer: { position: 'fixed', top: 0, bottom: 0, insetInlineStart: 0, zIndex: 31, width: 'min(300px, 86vw)', overflowY: 'auto', background: theme.surface, borderInlineEnd: `1px solid ${theme.border}`, padding: '0.5rem 0 1.5rem' },
  group: { padding: '0.7rem 1rem 0.25rem', fontSize: '0.68rem', color: theme.textSecondary, textTransform: 'uppercase', letterSpacing: '0.04em' },
  item: { display: 'block', width: '100%', padding: '0.55rem 1rem', background: 'none', border: 0, color: theme.text, fontSize: '0.9rem', textAlign: 'start', cursor: 'pointer', fontFamily: 'inherit', '&:hover': { background: 'rgba(255,255,255,0.05)' } },
  itemOn: { color: theme.primary, fontWeight: 650 },
  subHead: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '0.4rem', fontWeight: 650, borderTop: `1px solid ${theme.border}`, paddingTop: '0.7rem' },
  chev: { fontSize: '0.8rem', color: theme.textSecondary },
  subItem: { paddingInlineStart: '1.9rem', fontSize: '0.86rem' },
  sep: { height: 1, margin: '0.6rem 0', background: theme.border },
  bannerWrap: { margin: 0, padding: '0.6rem 0.9rem 0' },
  // the floating chat button, on every page but the chat (owner 2026-12-05)
  fab: { position: 'fixed', bottom: '1.1rem', insetInlineEnd: '1.1rem', width: 54, height: 54, borderRadius: '50%', background: theme.primary, color: '#fff', border: 'none', boxShadow: '0 4px 14px rgba(0,0,0,0.4)', cursor: 'pointer', zIndex: 20, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0, '&:hover': { background: theme.primaryHover } },
}));

// The main menu: the areas, each a chat (pages/Area.js) — Bank, Accounting and the GM for the chain admin (the accountant sees
// Accounting only). Under it the "Tools" submenu (owner 2026-12-04: "a sub menu: tools; move all the pages we've built so far,
// not part of the sections like bank, bookkeeping"): every page of its own — the bank lines, the detailed bank reconciliation,
// the statement reconciliation, the payments board, the שקלפ, the invoice archive, the supplier invoice tracking, the legal
// archive (ניהול משפטי — the Legal section itself is a plain chat, owner 2026-12-04) — chain admin only, folded unless the open page is one of them. The detailed pages
// (orders, staffing, payroll…) keep their routes, so links to them still work, but the menu does not list them.
// Below the separator: "סטטוס מערכת" (the System page, chain admin) above "הגדרות" (everyone — the language choice lives there since
// 2026-12-04, owner), then sign out.
// 2026-12-05 (owner: "remove all the sections and have only one: chat; whenever we are not on the chat show a floating chat icon"):
// the main menu is the one chat (/chat, every user — the CEO of the AI team reads every question); the Tools submenu stays.
function navGroups(isAdmin, isAccountant) {
  if (isAccountant) return [{ key: 'joya.nav.main', items: [['/chat', 'joya.nav.chat']] }];
  return [
    { key: 'joya.nav.main', items: [['/chat', 'joya.nav.chat']] },
    ...(isAdmin
      ? [
          {
            key: 'joya.nav.tools',
            sub: true,
            items: [
              ['/bank/lines', 'joya.nav.bankLines'],
              ['/accounting/bank-recon', 'joya.bankRecon.title'],
              ['/accounting/bank-missing', 'joya.bm.title'],
              ['/accounting/statement-recon', 'joya.sr.title'],
              ['/payments', 'joya.nav.payments'],
              ['/cheques', 'joya.nav.cheques'],
              ['/invoices', 'joya.nav.invoices'],
              ['/invoices/tracking', 'joya.it.title'],
              ['/legal/manage', 'joya.nav.legalManage'],
            ],
          },
        ]
      : []),
  ];
}
/** The menu item the path belongs to: the longest item path that is the path or a parent of it (so /bank/lines is not "בנק"). */
function activeItem(groups, pathname) {
  let best = null;
  for (const g of groups) for (const [path] of g.items) if ((pathname === path || pathname.startsWith(`${path}/`)) && (!best || path.length > best.length)) best = path;
  return best;
}

function Shell() {
  const theme = useTheme();
  const c = useStyles(theme);
  const { t, dir } = useT();
  const j = useJoya();
  const navigate = useNavigate();
  const where = useLocation();
  const [open, setOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(null); // null = folded unless the open page is a tool
  const signOut = () => fetch('/api/logout', { method: 'POST', credentials: 'same-origin' }).then(() => window.location.assign('/'));

  useEffect(() => setOpen(false), [where.pathname]);
  // the top bar's height, as a CSS variable, so a page header that sticks (Page sticky) sits right under it.
  // A callback ref: the bar appears only after the loading screen, so a one-time effect would miss it.
  const barWatch = useRef(null);
  const barRef = useCallback((el) => {
    barWatch.current?.disconnect();
    barWatch.current = null;
    if (!el) return document.documentElement.style.removeProperty('--joya-bar');
    const set = () => document.documentElement.style.setProperty('--joya-bar', `${el.offsetHeight}px`);
    set();
    if (typeof ResizeObserver === 'function') { barWatch.current = new ResizeObserver(set); barWatch.current.observe(el); }
  }, []);

  if (j.loading) return <Loading />;
  if (j.error) {
    return (
      <div style={{ padding: '2rem 1rem', minHeight: '100vh', background: theme.background }}>
        <ErrorBox error={j.error} />
        <button className={c.item} onClick={signOut}>
          {t('account.signOut')}
        </button>
      </div>
    );
  }
  const me = j.me;
  const isAccountant = me.role === 'ACCOUNTANT';
  // the section (a main-menu area) is named only here, in the middle of the top bar
  const section = Object.keys(AREAS).find((a) => where.pathname === `/${a}` || where.pathname.startsWith(`/${a}/`)) || null;
  const go = (path) => navigate(path);
  const groups = navGroups(me.isAdmin, isAccountant);
  const active = activeItem(groups, where.pathname);
  const showDemo = j.anyDemo(j.scope);

  return (
    <div style={{ minHeight: '100vh', background: theme.background, color: theme.text }}>
      <UpdateDialog />
      <div ref={barRef} className={c.bar}>
        <div className={c.barStart}>
          <button className={c.iconBtn} onClick={() => setOpen(true)} aria-label={t('menu.open')} aria-expanded={open}>
            ☰
          </button>
          <img className={c.logo} src="/logo.png" alt="" />
          <div className={c.brand}>
            <bdi dir="ltr">Joya Headquarter</bdi>
            <span className={c.brandSub}>{t(`joya.role.${me.role}`)}</span>
          </div>
        </div>
        <h1 className={c.section}>{section ? t(`joya.area.${section}.title`) : ''}</h1>
        <div className={c.pick}>
          <select className={c.loc} value={pickValue(j)} onChange={(e) => pick(j, e.target.value)} aria-label={t('joya.location')}>
            {me.isAdmin && j.companies.length > 1 && <option value="">{t('joya.allCompanies')}</option>}
            {j.companies.map((co) => (
              <React.Fragment key={co.key}>
                {/* a company is a choice of its own (admin): all its restaurants; for a manager it is a heading */}
                <option value={j.companies.length > 1 ? `co:${co.key}` : ''} disabled={!me.isAdmin}>
                  {co.label || t('joya.noCompany')}
                </option>
                {j.locations
                  .filter((l) => companyOf(l) === co.key)
                  .map((l) => (
                    <option key={l.id} value={l.id}>
                      {'\u00a0\u00a0\u00a0\u00a0'}
                      {l.name}
                    </option>
                  ))}
              </React.Fragment>
            ))}
          </select>
        </div>
      </div>

      {open && <div className={c.backdrop} onClick={() => setOpen(false)} />}
      {open && (
        <nav className={c.drawer} dir={dir} aria-label={t('joya.nav.label')}>
          {groups.map((g) => {
            const inGroup = g.items.some(([path]) => path === active);
            const folded = g.sub && !(toolsOpen ?? inGroup);
            return (
              <div key={g.key}>
                {g.sub ? (
                  <button type="button" className={`${c.item} ${c.subHead} ${inGroup ? c.itemOn : ''}`} onClick={() => setToolsOpen(folded)} aria-expanded={!folded}>
                    <span>{t(g.key)}</span>
                    <span className={c.chev} aria-hidden="true">{folded ? '▸' : '▾'}</span>
                  </button>
                ) : (
                  <div className={c.group}>{t(g.key)}</div>
                )}
                {folded
                  ? null
                  : g.items.map(([path, key]) => (
                      <button key={path} className={`${c.item} ${g.sub ? c.subItem : ''} ${path === active ? c.itemOn : ''}`} onClick={() => go(path)}>
                        {t(key)}
                      </button>
                    ))}
              </div>
            );
          })}
          <div className={c.sep} />
          {me.isAdmin && (
            <button className={`${c.item} ${where.pathname.startsWith('/system') ? c.itemOn : ''}`} onClick={() => go('/system')}>
              {t('joya.nav.system')}
            </button>
          )}
          <button className={`${c.item} ${where.pathname.startsWith('/settings') ? c.itemOn : ''}`} onClick={() => go('/settings')}>
            {t('joya.nav.settings')}
          </button>
          <div className={c.sep} />
          <button className={c.item} onClick={signOut}>
            {t('account.signOut')}
          </button>
        </nav>
      )}

      {showDemo && (
        <div className={c.bannerWrap}>
          <DemoBanner />
        </div>
      )}
      {where.pathname !== '/chat' && (
        <button type="button" className={c.fab} onClick={() => go('/chat')} aria-label={t('joya.nav.chat')} title={t('joya.nav.chat')}>
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M21 12a8 8 0 0 1-8 8H7l-4 3v-4.5A8 8 0 1 1 21 12z" />
          </svg>
        </button>
      )}

      <ShellDemoContext.Provider value={showDemo}>
      {isAccountant ? (
        <Routes>
          <Route path="chat" element={<Area area="chat" />} />
          <Route path="settings" element={<Settings />} />
          <Route path="*" element={<Navigate to="/chat" replace />} />
        </Routes>
      ) : (
      <Routes>
        <Route index element={<Navigate to="chat" replace />} />
        <Route path="chat" element={<Area area="chat" />} />
        {/* the old chat areas (2026-12-05): one chat now */}
        {['stock', 'people', 'performance', 'gm', 'bank', 'accounting', 'legal'].map((p) => (
          <Route key={p} path={p} element={<Navigate to="/chat" replace />} />
        ))}
        <Route path="bank/lines" element={me.isAdmin ? <BankLines /> : <Navigate to="/" replace />} />
        <Route path="accounting/bank-recon" element={me.isAdmin ? <BankRecon /> : <Navigate to="/" replace />} />
        <Route path="accounting/bank-missing" element={me.isAdmin ? <BankMissing /> : <Navigate to="/" replace />} />
        <Route path="accounting/statement-recon" element={me.isAdmin ? <StatementRecon /> : <Navigate to="/" replace />} />
        <Route path="payments" element={me.isAdmin ? <Payments /> : <Navigate to="/" replace />} />
        <Route path="cheques" element={me.isAdmin ? <Cheques /> : <Navigate to="/" replace />} />
        <Route path="invoices" element={me.isAdmin ? <Invoices /> : <Navigate to="/" replace />} />
        <Route path="invoices/tracking" element={me.isAdmin ? <InvoiceTracking /> : <Navigate to="/" replace />} />
        <Route path="legal/manage" element={me.isAdmin ? <Legal /> : <Navigate to="/" replace />} />
        <Route path="legal/:number" element={me.isAdmin ? <LegalCase /> : <Navigate to="/" replace />} />
        <Route path="system" element={me.isAdmin ? <System /> : <Navigate to="/" replace />} />
        <Route path="overview" element={me.isAdmin ? <Overview /> : <Navigate to="/workspace" replace />} />
        <Route path="workspace" element={<Workspace />} />
        <Route path="orders" element={<Orders />} />
        <Route path="orders/:id" element={<OrderList />} />
        <Route path="shortages" element={<Shortages />} />
        <Route path="learned" element={<Learned />} />
        <Route path="staffing" element={<Staffing />} />
        <Route path="staffing/:id" element={<StaffPlan />} />
        <Route path="rules" element={<Rules />} />
        <Route path="labor" element={<Labor />} />
        <Route path="payroll" element={<Payroll />} />
        <Route path="employees" element={<Employees />} />
        <Route path="sales" element={<Sales />} />
        <Route path="ask" element={<Ask />} />
        <Route path="data" element={<Data />} />
        <Route path="menu" element={<Menu />} />
        <Route path="settings" element={<Settings />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      )}
      </ShellDemoContext.Provider>
    </div>
  );
}

export default function JoyaApp() {
  return (
    <JoyaProvider>
      <Shell />
    </JoyaProvider>
  );
}
