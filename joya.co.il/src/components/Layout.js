import { useEffect, useState } from 'react';
import { Btn } from './ui.js';

const NAV = [
  { href: '/branches', label: 'הסניפים' },
  { href: '/events', label: 'אירועים' },
  { href: '/delivery', label: 'משלוחים' },
  { href: '/business-lunch', label: 'עסקיות' },
  { href: '/careers', label: 'דרושים' },
  { href: '/gift-card', label: 'Gift Card' },
];

export default function Layout({ site, path, children }) {
  return (
    <>
      <a className="skip" href="#main">דילוג לתוכן</a>
      <Header site={site} path={path} />
      <main id="main">{children}</main>
      <Footer site={site} />
      <CookieBar text={site.cookie} />
    </>
  );
}

function Header({ site, path }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    document.documentElement.classList.toggle('nav-open', open);
    return () => document.documentElement.classList.remove('nav-open');
  }, [open]);
  const active = (href) => (href === '/' ? path === '/' : path.startsWith(href));
  return (
    <header className="site-header">
      <div className="wrap header-row">
        <a className="brand" href="/" aria-label="ג'ויה – דף הבית">
          <img src="/img/brand/logo.png" alt="ג'ויה" width="674" height="391" />
        </a>
        <nav className="main-nav" aria-label="ניווט ראשי">
          <ul>
            {NAV.map((n) => (
              <li key={n.href}><a href={n.href} aria-current={active(n.href) ? 'page' : undefined}>{n.label}</a></li>
            ))}
          </ul>
        </nav>
        <div className="header-cta">
          <Btn href="/book" kind="primary" className="btn-sm">הזמינו שולחן</Btn>
          <button type="button" className="burger" aria-expanded={open} aria-controls="mobile-nav" onClick={() => setOpen(!open)}>
            <span className="sr-only">{open ? 'סגירת התפריט' : 'פתיחת התפריט'}</span>
            <i /><i /><i />
          </button>
        </div>
      </div>
      <div id="mobile-nav" className="mobile-nav" hidden={!open}>
        <ul>
          {NAV.map((n) => <li key={n.href}><a href={n.href}>{n.label}</a></li>)}
        </ul>
        <p className="mobile-nav-title">סניפים</p>
        <ul className="mobile-branches">
          {site.nav.map((b) => <li key={b.slug}><a href={`/branches/${b.slug}`}>{b.name}</a>{b.tag ? <small>{b.tag}</small> : null}</li>)}
        </ul>
      </div>
    </header>
  );
}

function Footer({ site }) {
  return (
    <footer className="site-footer">
      <div className="wrap footer-grid">
        <div className="footer-brand">
          <img src="/img/brand/logo-white.png" alt="ג'ויה" width="160" height="93" />
          <p>{site.fullName}. {site.tagline}.</p>
          <p className="social">
            <a href={site.social.instagram} target="_blank" rel="noopener">Instagram</a>
            <a href={site.social.facebook} target="_blank" rel="noopener">Facebook</a>
          </p>
        </div>
        <div>
          <h3>הסניפים</h3>
          <ul className="footer-branches">
            {site.nav.map((b) => <li key={b.slug}><a href={`/branches/${b.slug}`}>{b.name}</a></li>)}
          </ul>
        </div>
        <div>
          <h3>עוד</h3>
          <ul>
            <li><a href="/book">הזמנת שולחן</a></li>
            <li><a href="/delivery">משלוחים ואיסוף עצמי</a></li>
            <li><a href="/events">אירועים</a></li>
            <li><a href="/business-lunch">עסקיות צהריים</a></li>
            <li><a href="/gift-card">שובר מתנה</a></li>
            <li><a href="/careers">דרושים</a></li>
            <li><a href="/blog">הבלוג שלנו</a></li>
            <li><a href="/accessibility">הסדרי נגישות</a></li>
            <li><a href="/privacy">מדיניות פרטיות</a></li>
          </ul>
        </div>
      </div>
      <div className="wrap footer-legal">
        <p>{site.alcoholWarning}</p>
        <p>© {new Date().getFullYear()} ג'ויה</p>
      </div>
    </footer>
  );
}

function CookieBar({ text }) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    try { if (!localStorage.getItem('joya-cookie-ok')) setShow(true); } catch { /* private mode */ }
  }, []);
  if (!show) return null;
  const ok = () => { try { localStorage.setItem('joya-cookie-ok', '1'); } catch { /* ignore */ } setShow(false); };
  return (
    <div className="cookie-bar" role="region" aria-label="עוגיות">
      <p>{text} <a href="/privacy">למדיניות הפרטיות</a></p>
      <button type="button" className="btn btn-outline btn-sm" onClick={ok}>קראתי</button>
    </div>
  );
}
