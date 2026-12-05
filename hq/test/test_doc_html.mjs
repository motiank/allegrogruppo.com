// The legal writer's document as HTML for Drive (lib/docHtml.js) and its JSON made safe (runner/team/drafter.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { markdownToHtmlBody, documentHtml, documentName, DRAFT_NOTICE } from '../lib/docHtml.js';
import { normalizeDraft, draftPrompt, documentTurns } from '../runner/team/drafter.js';

test('markdown → html: headings, numbered paragraphs, bullets, bold, a rule, paragraphs; text escaped', () => {
  const html = markdownToHtmlBody('# תגובה\n\nבבית משפט השלום <בתל אביב>\n\n## רקע עובדתי\n1. **המבקש** הגיש\n2. שני\n\n- נקודה\n\n---\nסוף & סיום');
  assert.ok(html.includes('<h1>תגובה</h1>'));
  assert.ok(html.includes('<p>בבית משפט השלום &lt;בתל אביב&gt;</p>'));
  assert.ok(html.includes('<h2>רקע עובדתי</h2>'));
  assert.ok(html.includes('<ol><li><b>המבקש</b> הגיש</li><li>שני</li></ol>'));
  assert.ok(html.includes('<ul><li>נקודה</li></ul>'));
  assert.ok(html.includes('<hr>') && html.includes('<p>סוף &amp; סיום</p>'));
  assert.ok(markdownToHtmlBody('## א\n1. x\n\n## ב\n3. y\n4. z').includes('<ol start="3"><li>y</li><li>z</li></ol>'), 'the numbering goes on through the sections');
});

test('the page: rtl for Hebrew, ltr for English, the first heading is the title', () => {
  const he = documentHtml({ markdown: '# בקשה לעיכוב הליכים\n\nטקסט' });
  assert.ok(he.includes('dir="rtl"') && he.includes('<title>בקשה לעיכוב הליכים</title>') && he.includes('text-align: right'));
  const en = documentHtml({ title: 'Demand letter', markdown: 'Dear Sir' });
  assert.ok(en.includes('dir="ltr"') && en.includes('<title>Demand letter</title>'));
  assert.equal(documentName('תגובה: ת"א 1/2', new Date('2026-12-05T10:00:00')), 'תגובה ת א 1 2 · 2026-12-05 · Joya');
});

test('the writer\'s JSON made safe: the notice is appended once, a short document is none, the title falls back to the heading', () => {
  const d = normalizeDraft({ title: ' בקשה ', document: '# בקשה לעיכוב הליכים\n\n1. ' + 'פסקה ארוכה מספיק. '.repeat(5), reply: 'הטיוטה מוכנה', missing: ['שם עו"ד', 7, ''] });
  assert.equal(d.title, 'בקשה');
  assert.ok(d.document.endsWith(`*${DRAFT_NOTICE.he}*`));
  assert.deepEqual(d.missing, ['שם עו"ד']);
  assert.equal(normalizeDraft(d, { lang: 'he' }).document.split(DRAFT_NOTICE.he).length, 2, 'the notice once');
  const q = normalizeDraft({ document: 'short', reply: 'מה הכוונה?' });
  assert.equal(q.document, null);
  assert.equal(q.reply, 'מה הכוונה?');
  assert.equal(normalizeDraft({ document: '# כותרת\n\n' + 'x'.repeat(60) }).title, 'כותרת');
  assert.equal(normalizeDraft(null).reply, '');
});

test('the prompt: first draft vs a dialogue turn with the current document and its earlier turns', () => {
  const ctx = { request: { question: 'תנסח תגובה', lang: 'he' }, today: '2026-12-05', task: { userQuestion: 'תנסח תגובה' } };
  const first = draftPrompt({ ctx, scopeLine: 'scope', results: [{ calc: 'legal_case', params: { q: 'x' }, result: { found: 1 } }] });
  assert.ok(first.startsWith('Write the legal document') && first.includes('<results>') && !first.includes('<document>'));
  const history = [{ question: 'תנסח', answer: 'מוכן', documentId: 'D1' }, { question: 'כמה מכרנו', answer: '5' }, { question: 'קצר את הרקע', answer: 'קוצר', documentId: 'D1' }];
  const turns = documentTurns(history, 'D1');
  assert.equal(turns.length, 2);
  const next = draftPrompt({ ctx: { ...ctx, request: { question: 'הוסף סעיף', lang: 'he' } }, scopeLine: 'scope', results: [], document: { title: 'בקשה', text: 'טקסט המסמך', version: 2 }, turns });
  assert.ok(next.startsWith('Work on the document') && next.includes('<document>') && next.includes('טקסט המסמך') && next.includes('<history>') && next.includes('no new facts'));
});
