# joya.co.il — the Joya restaurants' site

The public site of the Joya chain (8 Italian chef restaurants), rebuilt from the old
WordPress site on 2026-12-08: React, rendered on the server (SSR), fresh design,
Hebrew and right-to-left. Every page is HTML from the server (good for Google and
for links shared on WhatsApp); the browser then "hydrates" it, which means React
takes over the same HTML so the small interactive parts work (menu drawer, forms,
picture gallery). Moving between pages is a normal page load.

## Folders

```
joya.co.il/
├── server/
│   ├── server.js      Express entry (port 3025). Dev: Vite middleware. Prod: dist/.
│   ├── data.js        Page data from content/*.json + old-address redirects
│   └── leads.js       POST /api/lead — the forms (contact, event, job) → data/leads.jsonl
├── src/
│   ├── entry-server.js / entry-client.js   render on the server / hydrate in the browser
│   ├── App.js, routes.js                   the pages and their paths
│   ├── components/    Layout (header, footer, cookie bar), ui, LeadForm, Gallery, BranchBoard
│   ├── pages/         Home, Branches, Branch, Menu, Events, Careers, Delivery, BusinessLunch,
│   │                  Book, GiftCard, Accessibility, Privacy, Blog, Post, NotFound
│   └── styles.css     one stylesheet, tokens at the top
├── content/           ALL the words and facts (edit these, not the code)
│   ├── site.json      home texts, reviews, events, careers, business lunch, legal texts
│   ├── branches.json  every branch: address, phone, hours, kosher, links, texts, photos
│   ├── menus.json     the menus (parsed from the old site's menu pages)
│   ├── pages.json     privacy policy, blog posts
│   └── images.json    the picture list per branch (made by the picture script)
├── public/
│   ├── img/           WebP pictures (branches/<slug>/NN.webp + -s small, home/, brand/)
│   └── menus/         the PDF menus (compressed copies of the old site's files)
├── data/              leads.jsonl (not in git)
├── index.html         the HTML shell
└── vite.config.js
```

## Run

From the repo root:

```bash
npm run joyaDev      # development on http://localhost:3025 (hot reload)
npm run joya:build   # builds joya.co.il/dist (client + server bundles)
npm run joya         # production server from dist/ (port JOYA_SITE_PORT, default 3025)
```

Settings (root `.env`, all optional): `JOYA_SITE_PORT` (3025), `JOYA_SITE_PUBLIC_URL`
(`https://joya.co.il`, used for canonical and Open Graph links),
`JOYA_SITE_LEADS_WEBHOOK_URL` + `JOYA_SITE_LEADS_WEBHOOK_ENABLED=true` (every lead is
also POSTed there as JSON, without the sender's IP address — the same Make.com idea
as the events service).

## Pages

| Path | What |
|---|---|
| `/` | home: hero, the branch board, about, events, reviews, gift card |
| `/branches`, `/branches/:slug` | the list, one branch (facts, actions, hours, text, gallery, contact form) |
| `/branches/:slug/menu` | the branch's menu with a sticky section nav |
| `/events`, `/careers` | texts + lead forms |
| `/delivery`, `/business-lunch`, `/book`, `/gift-card` | the ordering / booking / voucher pages |
| `/accessibility`, `/privacy`, `/blog`, `/blog/:slug` | legal + the 6 old blog posts |
| `POST /api/lead` | the forms; honeypot + 12 posts per hour per address |

Old WordPress addresses (`/גויה-תל-אביב/`, `/תפריט-רעננה/`, `/events/`, …) answer
with a 301 to the new page (`REDIRECTS` in `server/data.js`); `/wp-*` answers 410.

Branch slugs: tel-aviv, raanana, petah-tikva, modiin, netanya, rosh-pina, or-yam,
reut. Joya De Italia was removed on the owner's request (2026-12-08). `herzliya` exists in `branches.json` with `"listed": false` (the old
site no longer lists it on the home page) — set `listed` to true to show it again.

## Content notes

- Facts (addresses, phones, hours, kosher, booking / delivery / event links, texts)
  were copied from joya.co.il on 2026-12-08. The "news" line on the home page
  (`site.json` → `home.news`) is the old site's text; blank it to hide the strip.
- Menus: the Hebrew menus were parsed from the old site's menu pages. The kosher
  branches (Netanya, Rosh Pina, Or Yam, Reut) list no prices on the old
  site either. English / French / Russian menus are PDFs in `public/menus/`.
- Pictures: the old site's photos, resized to WebP (max 1600 px + a 720 px copy).
  To add or change pictures, put the originals through a `sharp` resize and update
  `content/images.json` (`{ src, w, h }` per picture, `src` without the extension).
- Forms do not send email yet: leads are saved to `data/leads.jsonl` on the server
  and, if `JOYA_SITE_LEADS_WEBHOOK_URL` is set, forwarded to that webhook.
- Gift card: the BUYME page is embedded in an iframe (same as the old site).

## Deploy

On the droplet (2026-12-08): `joya-site.service` runs `npm run joya` as user `twit`
from the repo; nginx `sites-available/joya.co.il` proxies `joya.co.il` and `www` to
`http://127.0.0.1:3025`. After every pull: `npm run joya:build` then
`systemctl restart joya-site`. HTTPS: once the DNS A records of joya.co.il and
www.joya.co.il point to 157.245.241.116, run
`certbot --nginx -d joya.co.il -d www.joya.co.il` (it adds the 443 block and the
redirect from http).
