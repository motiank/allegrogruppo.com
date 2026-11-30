// Runs inside the נט המשפט personal area. It does the few page steps the update needs, when the extension's manager
// (background.js) asks: find a case with the page's own search box, open its paper folder, read the paper list, and
// find the site's link to the new interface (court_new.js fetches the papers there). It never reads or touches the login.
(() => {
  const H = '#Header1_CaseLocatorHeaderUC2_';
  const $ = (q) => document.querySelector(q);
  const setValue = (el, v) => { el.focus(); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
  const firstCaseNumber = () => (document.body.innerText.match(/\b\d{1,6}-\d{2}-\d{2}\b/) || [null])[0];
  const generalError = () => /שגיאה כללית/.test(document.body.innerText.slice(0, 4000));
  // the greeting of the personal area, when the page has one ("שלום <name>") — only recorded with the run, never a decision
  const userName = () => (document.body.innerText.slice(0, 4000).match(/שלום[,:]?\s+([^\n|·]{2,40}?)(?=\s*(?:\n|\||·|$))/) || [null, ''])[1].trim();
  // the ID number of the person logged in, shown at the top of the personal area (owner 2026-11-28). Looked for in the page's
  // text, its input fields and its title: after a label ("ת.ז.", "מספר זהות"…) first, else the first 9-digit number whose Israeli
  // check digit is right (so a phone number in a footer is not taken). Only hashed by the extension's manager, never sent as it is.
  const validId = (d) => { let sum = 0; for (let i = 0; i < 9; i++) { let v = Number(d[i]) * ((i % 2) + 1); if (v > 9) v -= 9; sum += v; } return sum % 10 === 0; };
  const idNumber = () => {
    const texts = [document.body.innerText, ...[...document.querySelectorAll('input')].map((i) => i.value || ''), document.title].join('\n');
    const t = texts.replace(/(\d)[ \-](?=\d)/g, '$1'); // "022 720304" / "022-720304" → one number
    const byLabel = t.match(/(?:ת\.?\s?ז\.?|ת"ז|ת״ז|מס(?:פר)?\.?\s*(?:ת\.?ז\.?|זהות)|תעודת זהות|מזהה)\s*:?\s*(\d{9})(?!\d)/);
    if (byLabel) return byLabel[1];
    for (const m of t.matchAll(/(?<!\d)(\d{9})(?!\d)/g)) if (validId(m[1])) return m[1];
    return '';
  };

  // Clicks are done by court_main.js, in the page's own world: many links of this site are "javascript:" links, and
  // the browser blocks those when an extension's own script clicks them.
  function askMain(type, what) {
    return new Promise((resolve) => {
      const id = Math.random().toString(36).slice(2);
      const on = (ev) => { if (ev.source === window && ev.data?.source === 'joya-court-main' && ev.data.id === id) { window.removeEventListener('message', on); resolve(ev.data); } };
      window.addEventListener('message', on);
      window.postMessage({ source: 'joya-court', type, what, id }, location.origin);
      setTimeout(() => { window.removeEventListener('message', on); resolve(null); }, 4000);
    });
  }

  const handlers = {
    where: () => ({ path: location.pathname, title: document.title, hasSearch: !!$(H + 'BamaCaseNumberTextBoxHT'), generalError: generalError(), firstCase: firstCaseNumber(), userName: userName(), idNumber: idNumber() }),
    openCase: async ({ number }) => {
      const m = /^(\d+)-(\d\d)-(\d\d)$/.exec(number);
      const no = $(H + 'BamaCaseNumberTextBoxHT'), my = $(H + 'BamaMonthYearTextBoxHT'), go = $(H + 'SearchHeaderCaseButton');
      if (!m || !no || !my || !go) return { ok: false, error: 'the case search box was not found' };
      setValue(no, m[1]);
      setValue(my, m[2] + m[3]);
      const c = await askMain('click', 'search');
      return c?.ok ? { ok: true } : { ok: false, error: c?.error || 'the page did not answer the search click' };
    },
    openPaperFolder: async () => {
      const c = await askMain('click', 'paper');
      return c?.ok ? { ok: true } : { ok: false, error: c?.error || 'the page did not answer the paper folder click' };
    },
    rows: async () => {
      const r = await askMain('rows');
      const href = $('a[href*="btnDownloadDocument"]')?.getAttribute('href') || '';
      const arg = (href.match(/,\s*"([^"]+)"\)/) || [])[1] || '';
      return { ok: !!r?.ready, rows: r?.rows || [], caseId: Number(arg.split('&')[0]) || null, argTail: arg.split('&').slice(2).join('&') || '1', firstCase: firstCaseNumber(), generalError: generalError(), path: location.pathname };
    },
    // The same request the "הורדת מסמך" icon sends, sent by the page itself (its own form, same origin), without following
    // the site's answer: a redirect = the site gave the file's link (the manager reads it from the browser's request log
    // and fetches the file); a page instead = the site's refusal. Found 2026-11-30: a request sent by the extension itself
    // was refused (403) since 2026-11-21, while the page's own request is answered as before.
    paperRequest: async ({ arg }) => {
      const f = document.forms[0];
      if (!f) return { ok: false, error: 'the page form was not found' };
      const fd = new FormData(f);
      fd.set('__EVENTTARGET', '_ctl0:btnDownloadDocument');
      fd.set('__EVENTARGUMENT', arg);
      const res = await fetch(f.action, { method: 'POST', body: new URLSearchParams(fd), credentials: 'include', redirect: 'manual' });
      if (res.type === 'opaqueredirect') return { ok: true };
      const text = res.ok ? await res.text().catch(() => '') : '';
      if (/המסמך אינו זמין/.test(text)) return { ok: false, error: 'the old interface says the paper is not available now' };
      return { ok: false, error: res.ok ? 'the old interface sent a page, not a file' : `the old interface answered ${res.status}` };
    },
    // the site's own link to the new interface (same login): its address, so the manager can move the tab there
    newUiLink: () => {
      const a = [...document.querySelectorAll('a')].find((x) => /NGCS\.Web\.Secured\.LE/i.test(x.href || '') || /(ממשק|אתר|תצוגה)\s*(ה)?חדש/.test(x.innerText || ''));
      return { href: a && /^https?:/.test(a.href || '') ? a.href : '', text: a ? (a.innerText || '').trim().slice(0, 60) : '' };
    },
  };

  chrome.runtime.onMessage.addListener((m, _sender, reply) => {
    const fn = handlers[m?.cmd];
    if (!fn) return false;
    Promise.resolve().then(() => fn(m)).then(reply, (e) => reply({ ok: false, error: String(e.message || e) }));
    return true;
  });
})();
