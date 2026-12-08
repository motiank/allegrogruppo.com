// Page data for the server render. Reads joya.co.il/content/*.json once at
// start. This file runs from server/ in development and from dist/server/ in
// production, so the content folder is found by walking up from here.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const findContent = () => {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 4; i += 1) {
    const c = join(dir, 'content');
    if (fs.existsSync(join(c, 'site.json'))) return c;
    dir = dirname(dir);
  }
  throw new Error('joya.co.il/content not found');
};
const CONTENT = findContent();
const read = (f) => JSON.parse(fs.readFileSync(join(CONTENT, f), 'utf8'));

const site = read('site.json');
const branchesAll = read('branches.json').branches;
const images = read('images.json');
const menus = read('menus.json');
const pages = read('pages.json');

const branches = branchesAll.filter((b) => b.listed !== false).map((b) => ({ ...b, images: images[b.slug] || [] }));
const bySlug = new Map(branchesAll.map((b) => [b.slug, { ...b, images: images[b.slug] || [] }]));

// What every page gets: the site's words, the menu, the branch list for the header/footer.
const common = () => ({
  site: {
    name: site.name, fullName: site.fullName, tagline: site.tagline, social: site.social,
    alcoholWarning: site.alcoholWarning, cookie: site.cookie, giftCard: { url: site.giftCard.url },
    deliveryHub: site.deliveryHub,
    nav: branches.map((b) => ({ slug: b.slug, name: b.name, city: b.city, tag: b.tag })),
  },
});

const cardOf = (b) => ({
  slug: b.slug, name: b.name, city: b.city, latin: b.latin, area: b.area || null, tag: b.tag, kosher: b.kosher,
  address: b.address, phone: b.phone, waze: b.waze, hours: b.hours, actions: b.actions, businessLunch: !!b.businessLunch,
  image: b.images[0] || null, menus: b.menus,
});

const restaurantLd = (b, publicUrl) => ({
  '@context': 'https://schema.org', '@type': 'Restaurant', name: b.name, servesCuisine: 'Italian',
  telephone: b.phone, address: { '@type': 'PostalAddress', streetAddress: b.address, addressCountry: 'IL' },
  url: `${publicUrl}/branches/${b.slug}`, image: b.images[0] ? `${publicUrl}${b.images[0].src}.webp` : undefined,
  acceptsReservations: b.actions?.reserve ? 'True' : 'False',
});

export async function loadPage(name, params, ctx) {
  const publicUrl = (ctx.publicUrl || '').replace(/\/$/, '');
  const base = common();
  switch (name) {
    case 'home':
      return { name, props: { ...base, home: site.home, branches: branches.map(cardOf), homeImages: images.home, chef: site.chef },
        meta: { title: '', description: `${site.home.about.title}. ${site.home.about.text}`.slice(0, 160) } };
    case 'branches':
      return { name, props: { ...base, branches: branches.map(cardOf) }, meta: { title: 'הסניפים שלנו', description: 'כל סניפי ג\'ויה: כתובת, שעות פתיחה, כשרות, הזמנת שולחן, משלוחים ואירועים.' } };
    case 'branch': {
      const b = bySlug.get(params.slug);
      if (!b) return notFound(base);
      return { name, props: { ...base, branch: b, menu: b.menuKey ? menus[b.menuKey] : null, giftCard: site.giftCard, homeImages: images.home, businessLunchWords: site.businessLunch },
        meta: { title: b.name, description: `${b.name}, ${b.address}. ${b.kosher ? b.kosher + '. ' : ''}${b.intro[0]}`.slice(0, 160), image: b.images[0] ? `${b.images[0].src}.webp` : undefined, jsonLd: restaurantLd(b, publicUrl) } };
    }
    case 'menu': {
      const b = bySlug.get(params.slug);
      if (!b || !b.menuKey || !menus[b.menuKey]) return notFound(base);
      return { name, props: { ...base, branch: cardOf(b), menu: menus[b.menuKey], pdfs: b.menus.filter((m) => m.href.endsWith('.pdf')), businessLunch: b.businessLunch },
        meta: { title: `תפריט ${b.name}`, description: `התפריט של ${b.name}: ${menus[b.menuKey].sections.map((s) => s.title).filter(Boolean).join(', ')}`.slice(0, 160) } };
    }
    case 'events':
      return { name, props: { ...base, events: site.events, branches: branches.map(cardOf), homeImages: images.home },
        meta: { title: 'אירועים', description: site.events.text[0].slice(0, 160) } };
    case 'careers':
      return { name, props: { ...base, careers: site.careers, branches: branches.map((b) => b.name), homeImages: images.home },
        meta: { title: 'דרושים', description: site.careers.text[1] } };
    case 'delivery':
      return { name, props: { ...base, branches: branches.map(cardOf), deliveryMenu: menus.delivery, deliveryHub: site.deliveryHub },
        meta: { title: 'משלוחים ואיסוף עצמי', description: 'הזמנת משלוח או איסוף עצמי מסניפי ג\'ויה, ותפריט המשלוחים.' } };
    case 'business':
      return { name, props: { ...base, words: site.businessLunch, menu: menus.business, branches: branches.filter((b) => b.businessLunch).map(cardOf) },
        meta: { title: 'עסקיות צהריים', description: `${site.businessLunch.deal} ${site.businessLunch.when}. ${site.businessLunch.includes}`.slice(0, 160) } };
    case 'book':
      return { name, props: { ...base, branches: branches.map(cardOf) }, meta: { title: 'הזמנת שולחן', description: 'בחרו סניף להזמנת שולחן בג\'ויה.' } };
    case 'giftcard':
      return { name, props: { ...base, giftCard: site.giftCard }, meta: { title: 'Gift Card – שובר מתנה', description: 'שובר מתנה לרשת ג\'ויה דרך BUYME.' } };
    case 'accessibility':
      return { name, props: { ...base, branches: branchesAll.filter((b) => b.accessibility).map((b) => ({ slug: b.slug, name: b.name, listed: b.listed !== false, accessibility: b.accessibility })), siteText: site.accessibilitySite },
        meta: { title: 'הסדרי נגישות', description: 'פירוט אמצעי הנגישות בסניפי ג\'ויה ונגישות האתר.' } };
    case 'privacy':
      return { name, props: { ...base, privacy: pages.privacy }, meta: { title: 'מדיניות פרטיות', description: pages.privacy.sections[0].paragraphs[0].slice(0, 160) } };
    case 'blog':
      return { name, props: { ...base, posts: pages.blog.map(({ body, ...p }) => p) }, meta: { title: 'הבלוג שלנו', description: 'כתבות מהבלוג של ג\'ויה.' } };
    case 'post': {
      const p = pages.blog.find((x) => x.slug === params.slug);
      if (!p) return notFound(base);
      return { name, props: { ...base, post: p, more: pages.blog.filter((x) => x.slug !== p.slug).map(({ body, ...x }) => x) }, meta: { title: p.title, description: p.excerpt.slice(0, 160) } };
    }
    default:
      return notFound(base);
  }
}

const notFound = (base) => ({ name: 'notfound', props: { ...base }, meta: { title: 'הדף לא נמצא', noindex: true }, status: 404 });

// Every public page, for /sitemap.xml.
export const sitemapPaths = () => [
  '/', '/branches', '/events', '/careers', '/delivery', '/business-lunch', '/book', '/gift-card', '/accessibility', '/privacy', '/blog',
  ...branches.map((b) => `/branches/${b.slug}`),
  ...branches.filter((b) => b.menuKey && menus[b.menuKey]).map((b) => `/branches/${b.slug}/menu`),
  ...pages.blog.map((p) => `/blog/${p.slug}`),
];

// Old WordPress addresses → the new pages (kept so shared links and Google keep working).
export const REDIRECTS = {
  'גויה-תל-אביב': '/branches/tel-aviv', 'גויה-רעננה': '/branches/raanana', 'גויה-פתח-תקווה': '/branches/petah-tikva',
  'גויה-מודיעין': '/branches/modiin', 'גויה-עיר-ימים-נתניה': '/branches/netanya', 'גויה-ראש-פינה': '/branches/rosh-pina',
  'גויה-אור-ים': '/branches/or-yam', 'גויה-רעות-כשר': '/branches/reut', 'גויה-דה-איטליה-פת': '/branches',
  'גויה-הרצליה': '/branches/herzliya',
  'תפריט-תל-אביב-חדש': '/branches/tel-aviv/menu', 'תפריט-חדש': '/branches/tel-aviv/menu', 'תפריט-רעננה': '/branches/raanana/menu',
  'תפריט-פתח-תקווה': '/branches/petah-tikva/menu', 'תפריט-מודיעין': '/branches/modiin/menu', 'תפריט-נתניה': '/branches/netanya/menu',
  'תפריט-ראש-פינה': '/branches/rosh-pina/menu', 'תפריט-אור-ים': '/branches/or-yam/menu', 'תפריט-tlv-kosher': '/branches/reut/menu',
  'תפריט-גויה-דה-איטליה-פת': '/branches', 'netanya-menu': '/menus/joya-netanya-menu-en.pdf',
  'netanya-french-menu': '/menus/joya-netanya-menu-fr.pdf', 'netanya-russian-menu': '/menus/joya-netanya-menu-ru.pdf',
  'אירועים': '/events', 'אירועים-2': '/events', 'events': '/events', 'תפריטי-אירועים-לדוגמא': '/menus/joya-events-menus.pdf',
  'דרושים': '/careers', 'עסקיות': '/business-lunch', 'תפריט-משלוחים': '/delivery', 'הזמן-שולחן': '/book', 'gift-card': '/gift-card',
  'הסדרי-נגישות': '/accessibility', 'privacy-policy': '/privacy', 'בלוג': '/blog',
  'מסעדות-לא-כשרות': '/blog/non-kosher-restaurants', 'משלוחים-רעננה-שבת': '/blog/delivery-raanana-shabbat',
  'מסעדות-איטלקיות-בשרון-והסביבה': '/blog/italian-restaurants-sharon', 'מסעדה-טובה-ברמת-החייל': '/blog/good-restaurant-ramat-hachayal',
  'מסעדה-ברעננה-מומלצת': '/blog/recommended-restaurant-raanana', 'אירועים-פרטיים-בתל-אביב': '/blog/private-events-tel-aviv',
  'עמוד-גלריה-תל-אביב': '/branches/tel-aviv', 'עמוד-גלריה-רעננה': '/branches/raanana', 'עמוד-גלריה-פתח-תקווה': '/branches/petah-tikva',
  'עמוד-גלריה-מודיעין': '/branches/modiin', 'עמוד-גלריה-נתניה': '/branches/netanya', 'עמוד-גלריה-ראש-פינה': '/branches/rosh-pina',
  'עמוד-גלריה-גויה-דה-איטליה-פת': '/branches',
};
