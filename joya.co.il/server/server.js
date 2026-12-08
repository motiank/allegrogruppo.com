import express from 'express';
import dotenv from 'dotenv';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { leadsRouter } from './leads.js';
import { REDIRECTS, sitemapPaths } from './data.js';

// joya.co.il — server-side rendered React site of the Joya restaurants.
// Dev:  npm run joyaDev   (Vite in middleware mode, hot reload)
// Prod: npm run joya:build && npm run joya   (serves joya.co.il/dist)
const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');            // joya.co.il/
const REPO = join(ROOT, '..');                 // repo root (.env lives there)
dotenv.config({ path: join(REPO, '.env') });

const PORT = Number(process.env.JOYA_SITE_PORT || 3025);
const isDev = process.env.NODE_ENV === 'development';
const PUBLIC_URL = (process.env.JOYA_SITE_PUBLIC_URL || 'https://joya.co.il').replace(/\/$/, '');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '100kb' }));
app.use(express.urlencoded({ extended: false, limit: '100kb' }));

app.get('/health', (req, res) => res.json({ status: 'ok', service: 'joya-site', port: PORT }));
app.use('/api', leadsRouter());

// Files search engines and browsers ask for by name.
app.get('/robots.txt', (req, res) => res.type('text/plain').send(`User-agent: *\nAllow: /\nDisallow: /api/\nSitemap: ${PUBLIC_URL}/sitemap.xml\n`));
app.get('/sitemap.xml', (req, res) => {
  const urls = sitemapPaths().map((p) => `  <url><loc>${PUBLIC_URL}${p}</loc></url>`).join('\n');
  res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`);
});
app.get('/favicon.ico', (req, res) => res.redirect(301, '/img/brand/favicon.png'));
app.get('/index.html', (req, res) => res.redirect(301, '/'));

let vite = null;
let template = '';
let render = null;

if (isDev) {
  const { createServer } = await import('vite');
  vite = await createServer({
    configFile: join(ROOT, 'vite.config.js'),
    server: { middlewareMode: true },
    appType: 'custom',
  });
  app.use(vite.middlewares);
} else {
  const sirvDist = join(ROOT, 'dist/client');
  template = fs.readFileSync(join(sirvDist, 'index.html'), 'utf8');
  ({ render } = await import(join(ROOT, 'dist/server/entry-server.js')));
  app.use('/assets', express.static(join(sirvDist, 'assets'), { immutable: true, maxAge: '1y', index: false }));
  app.use(express.static(sirvDist, { index: false, maxAge: '1d' }));
}

// Old WordPress addresses (Hebrew slugs) → the new pages.
app.use((req, res, next) => {
  if (req.method !== 'GET') return next();
  let p;
  try { p = decodeURIComponent(req.path); } catch { return next(); }
  const slug = p.replace(/^\/|\/$/g, '').replace(/^\d{4}\/\d{2}\/\d{2}\//, '');
  const to = Object.hasOwn(REDIRECTS, slug) ? REDIRECTS[slug] : null;
  if (to && to !== p.replace(/\/$/, '')) return res.redirect(301, to);
  if (/^\/wp-/.test(p) || /\.php$/.test(p)) return res.status(410).end();
  next();
});

// Every other GET is a page: the server renders the HTML, the browser hydrates it.
app.get('*', async (req, res, next) => {
  if (req.path.includes('.') && !req.path.endsWith('.html')) return next(); // a missing file, not a page
  try {
    let html = template;
    let doRender = render;
    if (isDev) {
      html = fs.readFileSync(join(ROOT, 'index.html'), 'utf8');
      html = await vite.transformIndexHtml(req.originalUrl, html);
      ({ render: doRender } = await vite.ssrLoadModule('/src/entry-server.js'));
    }
    const page = await doRender(req.path, { publicUrl: PUBLIC_URL, query: req.query });
    // Function replacers: a "$" in the page path must never be read as a replace pattern.
    const out = html
      .replace('<!--app-head-->', () => page.head)
      .replace('<!--app-html-->', () => page.html)
      .replace(/\/\*app-data\*\/null\/\*app-data-end\*\//, () => safeJson(page.state));
    res.status(page.status || 200).set('Content-Type', 'text/html; charset=utf-8').send(out);
  } catch (e) {
    if (vite) vite.ssrFixStacktrace(e);
    console.error('[joya-site] render failed', req.path, e);
    res.status(500).set('Content-Type', 'text/html; charset=utf-8').send('<!doctype html><html lang="he" dir="rtl"><body><p>משהו השתבש. נסו שוב בעוד רגע.</p></body></html>');
  }
});

app.use((req, res) => res.status(404).end());

// JSON inside a <script>: never let "</script>" or U+2028 break out.
function safeJson(v) {
  return JSON.stringify(v).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

// In development only this machine may reach the server (Vite can serve source files).
app.listen(PORT, isDev ? '127.0.0.1' : undefined, () => {
  console.log(`[joya-site] ${isDev ? 'dev' : 'prod'} server on http://localhost:${PORT}`);
});
