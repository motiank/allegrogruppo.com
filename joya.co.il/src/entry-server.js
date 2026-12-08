import { renderToString } from 'react-dom/server';
import App from './App.js';
import { matchRoute } from './routes.js';
import { loadPage } from '../server/data.js';
import { escapeHtml } from './lib/text.js';

// Called by server/server.js for every page request.
export async function render(path, ctx = {}) {
  const { route, params } = matchRoute(path);
  const page = await loadPage(route.name, params, ctx);
  const props = { ...page.props, path };
  const html = renderToString(<App page={page.name} props={props} />);
  const state = { page: page.name, props };
  return { html, head: headTags(page.meta, path, ctx), state, status: page.status || 200 };
}

function headTags(meta, path, ctx) {
  const base = (ctx.publicUrl || '').replace(/\/$/, '');
  const url = base + (path === '/' ? '/' : path.replace(/\/$/, ''));
  const title = meta.title ? `${meta.title} | ג'ויה` : "ג'ויה – רשת מסעדות איטלקיות";
  const desc = meta.description || "ג'ויה – מסעדות השף האיטלקיות של השף בני אשכנזי: תל אביב, רעננה, פתח תקווה, מודיעין, נתניה, ראש פינה, אור ים ורעות.";
  const image = base + (meta.image || '/img/home/hero.webp');
  const tags = [
    `<title>${escapeHtml(title)}</title>`,
    `<meta name="description" content="${escapeHtml(desc)}" />`,
    `<link rel="canonical" href="${escapeHtml(url)}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="ג'ויה" />`,
    `<meta property="og:locale" content="he_IL" />`,
    `<meta property="og:title" content="${escapeHtml(title)}" />`,
    `<meta property="og:description" content="${escapeHtml(desc)}" />`,
    `<meta property="og:url" content="${escapeHtml(url)}" />`,
    `<meta property="og:image" content="${escapeHtml(image)}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="theme-color" content="#17402B" />`,
  ];
  if (meta.noindex) tags.push('<meta name="robots" content="noindex" />');
  if (meta.jsonLd) tags.push(`<script type="application/ld+json">${JSON.stringify(meta.jsonLd).replace(/</g, '\\u003c')}</script>`);
  return tags.join('\n    ');
}
