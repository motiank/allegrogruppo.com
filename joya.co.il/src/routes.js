// The site's pages. The server matches the path, loads the page's data
// (server/data.js) and renders; the browser hydrates the same page.
// Navigation between pages is a normal page load (fast, simple, good for Google).
import Home from './pages/Home.js';
import Branches from './pages/Branches.js';
import Branch from './pages/Branch.js';
import Menu from './pages/Menu.js';
import Events from './pages/Events.js';
import Careers from './pages/Careers.js';
import Delivery from './pages/Delivery.js';
import BusinessLunch from './pages/BusinessLunch.js';
import Book from './pages/Book.js';
import GiftCard from './pages/GiftCard.js';
import Accessibility from './pages/Accessibility.js';
import Privacy from './pages/Privacy.js';
import Blog from './pages/Blog.js';
import Post from './pages/Post.js';
import NotFound from './pages/NotFound.js';

export const routes = [
  { name: 'home', pattern: /^\/$/, Page: Home },
  { name: 'branches', pattern: /^\/branches\/?$/, Page: Branches },
  { name: 'menu', pattern: /^\/branches\/([a-z0-9-]+)\/menu\/?$/, params: ['slug'], Page: Menu },
  { name: 'branch', pattern: /^\/branches\/([a-z0-9-]+)\/?$/, params: ['slug'], Page: Branch },
  { name: 'events', pattern: /^\/events\/?$/, Page: Events },
  { name: 'careers', pattern: /^\/careers\/?$/, Page: Careers },
  { name: 'delivery', pattern: /^\/delivery\/?$/, Page: Delivery },
  { name: 'business', pattern: /^\/business-lunch\/?$/, Page: BusinessLunch },
  { name: 'book', pattern: /^\/book\/?$/, Page: Book },
  { name: 'giftcard', pattern: /^\/gift-card\/?$/, Page: GiftCard },
  { name: 'accessibility', pattern: /^\/accessibility\/?$/, Page: Accessibility },
  { name: 'privacy', pattern: /^\/privacy\/?$/, Page: Privacy },
  { name: 'blog', pattern: /^\/blog\/?$/, Page: Blog },
  { name: 'post', pattern: /^\/blog\/([a-z0-9-]+)\/?$/, params: ['slug'], Page: Post },
];

export const notFound = { name: 'notfound', Page: NotFound };

export function matchRoute(path) {
  for (const r of routes) {
    const m = r.pattern.exec(path);
    if (m) {
      const params = {};
      (r.params || []).forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
      return { route: r, params };
    }
  }
  return { route: notFound, params: {} };
}

export function pageFor(name) {
  return routes.find((r) => r.name === name)?.Page || NotFound;
}
