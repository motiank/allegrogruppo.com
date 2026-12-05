// A legal document from the legal writer (runner/team/drafter.js) as the HTML that Drive turns into a Google Doc (owner 2026-12-05:
// "prepare legal documents — Word / PDF"). Pure: Markdown in (headings, numbered and bulleted lists, bold, paragraphs) → one HTML page,
// right-to-left for Hebrew, with the document's own styles. Also the plain text of the Doc back to Markdown-like text is NOT done here:
// the writer reads the Doc's exported plain text as it is. Used by src/services/docs.js and the tests.

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const HEBREW = /[֐-׿]/;

/** Inline Markdown: **bold**, *italic*, `code` (kept plain); everything else escaped. */
function inline(s) {
  let out = esc(s);
  out = out.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
  out = out.replace(/(^|[^*])\*([^*\n]+?)\*(?!\*)/g, '$1<i>$2</i>');
  out = out.replace(/`([^`]+)`/g, '$1');
  return out;
}

/**
 * Markdown → HTML body elements (no page wrapper). Supported: "# " … "#### " headings, "1. " / "1) " numbered items (also "א. " Hebrew
 * letters are left as text), "- " / "* " / "• " bullets, "---" rule, "> " quote, blank-line paragraphs. Nested lists are flattened.
 */
export function markdownToHtmlBody(md) {
  const lines = String(md || '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let list = null; // { tag, items }
  let para = [];
  const flushPara = () => {
    if (para.length) out.push(`<p>${inline(para.join(' '))}</p>`);
    para = [];
  };
  // a numbered list that starts above 1 keeps its numbers (court papers number their paragraphs through the sections)
  const flushList = () => {
    if (list) out.push(`<${list.tag}${list.tag === 'ol' && list.start > 1 ? ` start="${list.start}"` : ''}>${list.items.map((x) => `<li>${inline(x)}</li>`).join('')}</${list.tag}>`);
    list = null;
  };
  for (const raw of lines) {
    const line = raw.replace(/\s+$/, '');
    const t = line.trim();
    if (!t) {
      flushPara();
      flushList();
      continue;
    }
    const h = /^(#{1,4})\s+(.*)$/.exec(t);
    if (h) {
      flushPara();
      flushList();
      out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`);
      continue;
    }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(t)) {
      flushPara();
      flushList();
      out.push('<hr>');
      continue;
    }
    const num = /^(\d{1,3})[.)]\s+(.*)$/.exec(t);
    const bul = /^[-*•]\s+(.*)$/.exec(t);
    if (num || bul) {
      flushPara();
      const tag = num ? 'ol' : 'ul';
      if (!list || list.tag !== tag) {
        flushList();
        list = { tag, items: [], start: num ? Number(num[1]) : 1 };
      }
      list.items.push(num ? num[2] : bul[1]);
      continue;
    }
    if (/^>\s?/.test(t)) {
      flushPara();
      flushList();
      out.push(`<blockquote>${inline(t.replace(/^>\s?/, ''))}</blockquote>`);
      continue;
    }
    // a line inside a list item that continues the item (indented) joins it
    if (list && /^\s{2,}/.test(line)) {
      list.items[list.items.length - 1] += ` ${t}`;
      continue;
    }
    flushList();
    para.push(t);
  }
  flushPara();
  flushList();
  return out.join('\n');
}

/**
 * The whole HTML page of a document: title, direction by the text's script, a readable font, the body. The first "# " heading of
 * the Markdown is the document's title when `title` is not given.
 */
export function documentHtml({ title = null, markdown = '' } = {}) {
  const md = String(markdown || '');
  const first = /^#\s+(.+)$/m.exec(md);
  const name = title || (first ? first[1].trim() : 'מסמך');
  const rtl = HEBREW.test(md) || HEBREW.test(name);
  const dir = rtl ? 'rtl' : 'ltr';
  const align = rtl ? 'right' : 'left';
  const body = markdownToHtmlBody(md);
  return `<!DOCTYPE html>
<html lang="${rtl ? 'he' : 'en'}" dir="${dir}">
<head>
<meta charset="utf-8">
<title>${esc(name)}</title>
<style>
body { font-family: Arial, 'David', sans-serif; font-size: 12pt; line-height: 1.6; direction: ${dir}; text-align: ${align}; }
p, li, blockquote, h1, h2, h3, h4 { direction: ${dir}; text-align: ${align}; }
h1 { font-size: 16pt; text-align: center; font-weight: bold; margin: 0 0 12pt; }
h2 { font-size: 13pt; font-weight: bold; margin: 14pt 0 6pt; }
h3 { font-size: 12pt; font-weight: bold; margin: 10pt 0 4pt; text-decoration: underline; }
h4 { font-size: 12pt; font-weight: bold; margin: 8pt 0 2pt; }
p { margin: 0 0 8pt; }
ol, ul { margin: 0 0 8pt; padding-${rtl ? 'right' : 'left'}: 24pt; }
li { margin: 0 0 4pt; }
blockquote { margin: 0 24pt 8pt; font-style: italic; }
hr { border: 0; border-top: 1px solid #999; margin: 12pt 0; }
</style>
</head>
<body>
${body}
</body>
</html>`;
}

/** A short file name for the Doc: the title, cleaned, and the date. */
export function documentName(title, when = new Date()) {
  const clean = String(title || 'מסמך משפטי').replace(/[\\/:*?"<>|#]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  const d = when instanceof Date ? when : new Date(when);
  return `${clean} · ${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} · Joya`;
}

// the closing note of every draft (owner: the draft is checked by a lawyer before it goes anywhere)
export const DRAFT_NOTICE = {
  he: 'טיוטה שהוכנה על ידי מערכת ה-AI של ג\'ויה מתוך מסמכי התיק בארכיון — לבדיקה ולאישור של עו"ד לפני הגשה או משלוח.',
  en: "A draft prepared by Joya's AI system from the case papers in the archive — to be checked and approved by a lawyer before filing or sending.",
};
