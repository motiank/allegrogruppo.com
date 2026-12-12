// The pure team router (lib/teamRouter.js) and the roster (runner/team/roster.js): which member a question goes to,
// the opinion mode, the access fallback, the per-member prompts and calcs. node --test test/test_team_router.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { routeByRules, adviceOf, normalizeRoute, isDraftRequest } from '../lib/teamRouter.js';
import { calcsOfGroups, groupOf, CALC_GROUPS } from '../lib/calcGroups.js';
import { ROLES, promptsFor, calcsFor, roleAllowed, badgeOf, knowledgeFor } from '../runner/team/roster.js';
import { PLAN_PROMPT, WRITE_PROMPT } from '../runner/hq-analyst.js';
import { advisorSystemPrompt, advicePrompt, formatOpinion } from '../runner/team/advisor.js';

const r = (q, o) => routeByRules(q, o);

test('the books, the bank, the cheques and the payments go to the bookkeeper (data), in any area', () => {
  for (const q of ['תראה לי את הצקים של סוחייב אחמד', 'התאמת בנקים לשנת 2026', 'שקלפ', 'דפי הבנק של חודש יוני', 'כרטסת של אוטו דגים', 'כמה נכנס מחברות האשראי בשבוע שעבר?', 'אני רוצה דוח יתרות ספקים', 'תשלם לאימפורט 20 אלף ב-5 תשלומים']) {
    const x = r(q, { area: 'STOCK' });
    assert.equal(x.role, 'bookkeeper', q);
    assert.equal(x.mode, 'data', q);
    assert.deepEqual(x.teams, ['accounting']);
  }
});

test('a professional question about the books or tax goes to the CPA with an opinion; a pure explanation needs no data', () => {
  const a = r('האם כדאי לנו למשוך דיבידנד או שכר מהחברה?', {});
  assert.equal(a.role, 'cpa');
  assert.equal(a.mode, 'both');
  assert.equal(a.depth, 'assess');
  const b = r('מה זה מספר הקצאה?', {});
  assert.equal(b.role, 'cpa');
  assert.equal(b.mode, 'advice');
  assert.equal(b.depth, 'explain');
  const c = r('אני רוצה לבנות תזרים מזומנים לפסטה לינה תעזור לי לבנות אותו', {});
  assert.equal(c.role, 'cpa');
  assert.equal(c.mode, 'both');
});

test('employees, wages and labor law go to the payroll accountant; cheque words win over employee words', () => {
  assert.equal(r('כמה עובדים פעילים יש ברעננה', {}).role, 'payroll');
  assert.equal(r('מי עזב ומי חדש ברעננה בנובמבר 2026?', {}).mode, 'data');
  const a = r('האם מגיע לסוחייב פיצויים ומה הסכום?', {});
  assert.equal(a.role, 'payroll');
  assert.equal(a.mode, 'both');
  assert.equal(a.depth, 'assess');
  const b = r('מה זה טופס 101', {});
  assert.equal(b.role, 'payroll');
  assert.equal(b.mode, 'advice');
  assert.equal(b.depth, 'explain');
  assert.equal(r('רשימת שקים של עובדים לשנת 2026 בכרטיס עובד 450001', {}).role, 'bookkeeper');
  assert.equal(r('שכר עובדים בספרים לעומת התלושים', {}).role, 'bookkeeper');
});

test('a request to WRITE a legal document goes to the legal writer; fetching or reading a paper stays the lawyer\'s', () => {
  for (const s of ['תנסח תגובה לבית המשפט בתיק 68499-05-26 לעיכוב ההליכים', 'תכין בקשה לדחיית הדיון בתיק של נאמן', 'תכתוב לי מכתב התראה לספק שלא שילם', 'צריך לכתוב תשובה משפטית בתיק הנוכחי כדי לעצור את ההליכים', 'טיוטת כתב הגנה בתביעה של העובד', 'draft a response to the court in the Bludman case to stop the proceedings', 'כתוב לי תשובה לבקשה של הצד השני']) {
    const a = r(s, { area: 'CHAT' });
    assert.equal(a.role, 'drafter', s);
    assert.equal(a.mode, 'data', s);
    assert.deepEqual(a.teams, ['legal'], s);
    assert.equal(isDraftRequest(s), true, s);
  }
  assert.equal(r('מנסח, תוסיף סעיף על ההוצאות', {}).by, 'address');
  assert.equal(r('מנסח, תוסיף סעיף על ההוצאות', {}).role, 'drafter');
  assert.equal(r('@drafter shorten the background', {}).role, 'drafter');
  for (const s of ['תן לי את כתב התביעה של בלודמן', 'מה כתוב בפסק הדין על הוצאות', 'מה כתוב בכתב ההגנה', 'האם כדאי להגיש ערעור על פסק הדין?']) {
    assert.equal(r(s, { area: 'CHAT' }).role, 'lawyer', s);
    assert.equal(isDraftRequest(s), false, s);
  }
  for (const [s, role] of [['תכין לי דוח מע"מ לחודש ספטמבר', 'bookkeeper'], ['תכתוב לי סיכום של המכירות השבוע', 'analyst'], ['תכין רשימת הזמנה לירקות', 'analyst'], ['שלח התראה לעובד', 'payroll']]) assert.equal(r(s, { area: 'CHAT' }).role, role, s);
});

test('court words go to the lawyer with the speciality by the words', () => {
  const a = r('איציק כנראה יכנס למעצר בית - מה עושים עם דיונים משפטיים', {});
  assert.equal(a.role, 'lawyer');
  assert.equal(a.speciality, 'criminal');
  assert.equal(a.mode, 'both');
  assert.deepEqual(a.teams, ['legal']);
  assert.equal(r('מה הסיפור עם בלודמן בתיק?', {}).speciality, 'business');
  assert.equal(r('מה ההחלטה האחרונה בתיק מול רשות המיסים?', {}).speciality, 'tax');
  assert.equal(r('מתי הדיון הבא בתיק של מאי מלכה?', {}).mode, 'data');
  // "אפשר" is not פש"ר, "עוד" is not עו"ד, "מתיקון" is not תיק
  assert.notEqual(r('אפשר את הצילום', { area: 'BANK' }).role, 'lawyer');
  assert.notEqual(r('עוד סכום בסך 1434 מחודש אוגוסט 2026', { area: 'ACCOUNTING' }).role, 'lawyer');
});

test('performance, stock, purchasing and mixed manpower-performance questions are the analyst\'s (2026-12-04)', () => {
  assert.equal(r('מהן ההכנסות של רעננה ברמה יומית בחודש זה', {}).role, 'analyst');
  assert.equal(r('ביצועי מלצרים החודש', { area: 'PERFORMANCE' }).role, 'analyst');
  assert.equal(r('אילו משמרות היו הכי עמוסות בשבוע שעבר?', {}).role, 'analyst');
  assert.equal(r('תכין רשימת הזמנה לירקות', {}).role, 'analyst');
  assert.equal(r('מהן ההכנסות של רעננה החודש', {}).mode, 'data');
  assert.deepEqual(r('מה עלות השכר באחוזים מהמכירות בנובמבר לפי סניף', {}).teams, ['analytics']);
  assert.equal(r('תן לי את זה בטבלה', { area: 'STOCK' }).role, 'analyst');
  assert.equal(r('אנליסט, למה ירדו המכירות בחיפה?', { area: 'BANK' }).by, 'address');
  // the books next to a sales word: the analyst has the books' analysis calcs; the bookkeeper's own things stay the bookkeeper's
  assert.equal(r('השווה את המכירות בקופה להכנסות בספרים בנובמבר', {}).role, 'analyst');
  assert.equal(r('מה הצפי להכנסות השבוע מכרטיסי אשראי', {}).role, 'analyst'); // the card income is a performance question (cards group)
  assert.equal(r('אילו שיקים של ספקי המזון נפרעו החודש', {}).role, 'bookkeeper');
  assert.equal(r('חשבוניות ספקים של נובמבר מול המכירות', {}).role, 'bookkeeper');
  assert.equal(r('תנועות הבנק של נובמבר עם ההכנסות', {}).role, 'bookkeeper');
  // a judgement about the books or tax on top of the analysis: the CPA advises on the analyst's data
  const c = r('האם כדאי להעלות מחירים לפי הרווח והפסד של הסניפים?', {});
  assert.equal(c.role, 'analyst');
  assert.equal(c.mode, 'both');
  assert.equal(c.adviser, 'cpa');
  const own = r('מה כדאי לעשות עם המשמרות החלשות לפי המכירות?', {});
  assert.equal(own.role, 'analyst');
  assert.equal(own.adviser, null);
  assert.equal(r('כמה מכרנו אתמול', {}).adviser, null);
});

test('an address at the start wins; a follow-up keeps the last member; the area is the default; nothing → null', () => {
  assert.equal(r('רו"ח, כמה מע"מ נשלם החודש?', {}).by, 'address');
  assert.equal(r('רו"ח, כמה מע"מ נשלם החודש?', {}).role, 'cpa');
  assert.equal(r('עו"ד: מה המצב בתיק של נחום?', {}).role, 'lawyer');
  assert.equal(r('@gm מה מצב העסק?', { area: 'BANK' }).role, 'gm');
  const f = r('ובאוקטובר', { area: 'STOCK', lastRole: 'bookkeeper' });
  assert.equal(f.role, 'bookkeeper');
  assert.equal(f.by, 'follow-up');
  assert.equal(r('תראה לי את התמונות', { area: 'MANPOWER', lastRole: 'bookkeeper' }).role, 'bookkeeper');
  assert.equal(r('תן לי את זה בטבלה', { area: 'MANPOWER' }).role, 'payroll');
  assert.equal(r('תן לי את זה בטבלה', { area: 'LEGAL' }).role, 'lawyer');
  assert.equal(r('תן לי את זה בטבלה', { area: 'GM' }).role, 'gm');
  assert.equal(r('תן לי את זה בטבלה', {}), null);
  assert.equal(r('', { area: 'BANK' }), null);
  assert.equal(r('מצורפת כרטסת, בצע התאמה', { attachment: true }).by, 'attachment');
  // the chat's object decides before the words: a staffing-plan chat is the payroll accountant's, an order-list chat the analyst's
  assert.deepEqual([r('כמה סועדים צפויים ביום שישי בבוקר?', { contextKind: 'STAFFING_PLAN' }).role, r('כמה סועדים צפויים ביום שישי בבוקר?', { contextKind: 'STAFFING_PLAN' }).by], ['payroll', 'context']);
  assert.equal(r('תוריד את העגבניות ל-5', { contextKind: 'ORDER_LIST' }).role, 'analyst');
  assert.equal(r('כמה סועדים היו ביום שישי בבוקר?', { contextKind: 'AREA' }).role, 'analyst');
});

test('adviceOf and normalizeRoute (the model router\'s answer made safe)', () => {
  assert.deepEqual(adviceOf('כמה מכרנו אתמול'), { mode: 'data', depth: null });
  assert.deepEqual(adviceOf('מה זה מע"מ תשומות'), { mode: 'advice', depth: 'explain' });
  assert.deepEqual(adviceOf('מה הסיכון אם לא נשלם בזמן'), { mode: 'both', depth: 'assess' });
  assert.deepEqual(normalizeRoute({ role: 'lawyer', mode: 'both', depth: 'assess', speciality: 'tax' }, 'x'), { role: 'lawyer', mode: 'both', depth: 'assess', speciality: 'tax', adviser: null, teams: ['legal'], by: 'model' });
  assert.equal(normalizeRoute({ role: 'nobody', mode: 'advice' }, 'x').role, 'gm');
  assert.equal(normalizeRoute({ role: 'gm', mode: 'advice' }, 'x').mode, 'data'); // the GM has no opinion step
  assert.equal(normalizeRoute({ role: 'analyst', mode: 'both', adviser: 'cpa' }, 'האם כדאי').adviser, 'cpa');
  assert.equal(normalizeRoute({ role: 'analyst', mode: 'data', adviser: 'cpa' }, 'x').adviser, null);
  assert.equal(normalizeRoute({ role: 'payroll', mode: 'both', adviser: 'cpa' }, 'x').adviser, null);
  assert.equal(normalizeRoute({ role: 'cpa', mode: 'weird' }, 'מה זה מקדמות').mode, 'advice');
  assert.equal(normalizeRoute(null), null);
});

test('every calc of the catalogue has a group; a member sees only its groups plus general', async () => {
  const { catalogue } = await import('../src/services/ai.js');
  const cat = catalogue();
  for (const c of cat) assert.ok(CALC_GROUPS[c.name], `${c.name} has no group in lib/calcGroups.js`);
  for (const c of cat) assert.equal(c.group, groupOf(c.name));
  assert.equal(calcsOfGroups(cat, null).length, cat.length);
  const pay = calcsFor('payroll', cat).map((c) => c.name);
  assert.ok(pay.includes('employees') && pay.includes('team_rules') && pay.includes('sales_by_shift'));
  assert.ok(!pay.includes('pnl') && !pay.includes('legal_case'));
  const law = calcsFor('lawyer', cat).map((c) => c.name);
  assert.deepEqual(law.filter((n) => n.startsWith('legal_')).length, 6); // + legal_tasks (2026-12-13)
  assert.ok(!law.includes('employees'));
  const bk = calcsFor('bookkeeper', cat).map((c) => c.name);
  assert.ok(bk.includes('bank_recon_report') && bk.includes('payments_summary') && bk.includes('payments_due') && bk.includes('bank_transactions'));
  assert.ok(!bk.includes('employees') && !bk.includes('order_list'));
  assert.equal(calcsFor('gm', cat).length, cat.length);
  // the analyst: its groups plus the seven books' analysis calcs by name, nothing else of the books
  const an = calcsFor('analyst', cat).map((c) => c.name);
  for (const n of ['sales_summary', 'order_list', 'labor_summary', 'cards_vs_bank', 'bank_summary', 'pnl', 'branch_costs', 'sales_vs_books', 'spending', 'cash_position', 'supplier_invoices', 'finance_status']) assert.ok(an.includes(n), n);
  for (const n of ['bank_recon_report', 'cheques', 'statement_compare', 'legal_case', 'payments_due', 'drive_invoices']) assert.ok(!an.includes(n), n);
  assert.equal(new Set(an).size, an.length);
});

test('the GM\'s prompts are the old analyst\'s (every part), the members\' are smaller and hold their own parts only', () => {
  const gm = promptsFor('gm');
  assert.equal(gm.plan, PLAN_PROMPT);
  assert.equal(gm.write, WRITE_PROMPT);
  assert.match(gm.version, /^joya-hq-1\+[0-9a-f]{8}$/);
  const law = promptsFor('lawyer');
  assert.ok(law.plan.length < gm.plan.length * 0.4, 'the lawyer plan prompt is well under half the GM\'s');
  assert.ok(law.plan.includes('Legal (משפטי') && !law.plan.includes('"רווח והפסד"'));
  assert.ok(law.write.includes('Hard rules') && law.write.includes('Tables:'));
  const pay = promptsFor('payroll');
  assert.ok(pay.plan.includes('MANPOWER CHANGES') && !pay.plan.includes('Legal (משפטי') && !pay.plan.includes('Payments (תשלומים'));
  const bk = promptsFor('bookkeeper');
  assert.ok(bk.plan.includes('The books (Hashavshevet') && bk.plan.includes('Payments (תשלומים') && !bk.plan.includes('MANPOWER CHANGES'));
  assert.notEqual(bk.version, gm.version);
  // every member: the shared head and tail
  for (const id of Object.keys(ROLES)) {
    const p = promptsFor(id);
    assert.ok(p.plan.startsWith('You work for "Joya Headquarter"') && p.plan.endsWith('are null.'), id);
    assert.ok(p.write.includes('Your job now: WRITE'), id);
  }
});

test('who may ask whom; the badge', () => {
  const admin = { role: 'CHAIN_ADMIN', isAdmin: true, payroll: true };
  const mgr = { role: 'LOCATION_MANAGER', isAdmin: false, payroll: true };
  const acc = { role: 'ACCOUNTANT', isAdmin: false };
  for (const id of Object.keys(ROLES)) assert.equal(roleAllowed(id, admin), true, id);
  assert.equal(roleAllowed('payroll', mgr), true);
  assert.equal(roleAllowed('cpa', mgr), false);
  assert.equal(roleAllowed('lawyer', mgr), false);
  assert.equal(roleAllowed('bookkeeper', mgr), false);
  assert.equal(roleAllowed('bookkeeper', acc), true);
  assert.equal(roleAllowed('payroll', acc), false);
  assert.equal(roleAllowed('gm', acc), true);
  assert.equal(badgeOf('lawyer', 'criminal'), 'עו"ד (פלילי)');
  assert.equal(badgeOf('lawyer', 'tax', 'en'), 'Lawyer (tax)');
  assert.equal(badgeOf('payroll'), 'חשב/ת שכר');
});

test('the advisor: a knowledge file per expert, the system prompt holds it, the opinion gets the title and the closing line', () => {
  for (const [role, spec] of [['cpa', null], ['payroll', null], ['lawyer', 'criminal'], ['lawyer', 'business'], ['lawyer', 'tax']]) {
    const k = knowledgeFor(role, spec);
    assert.ok(k.length > 1500, `${role} ${spec} knowledge file`);
    assert.ok(k.includes('טרם נבדק'), `${role} ${spec} is marked as not checked yet`);
    const sys = advisorSystemPrompt(role, spec);
    assert.ok(sys.includes('<knowledge>') && sys.includes(k.slice(0, 200)));
  }
  assert.equal(knowledgeFor('gm'), '');
  assert.ok(advisorSystemPrompt('lawyer', 'tax').includes('TAX law'));
  const p = advicePrompt({ ctx: { request: { question: 'האם מגיע פיצויים?', lang: 'he' }, today: '2026-12-03' }, scopeLine: 'scope', results: [{ calc: 'employees', params: {}, result: { rows: Array.from({ length: 40 }, (_, i) => i) } }], dataAnswer: 'ans', route: { depth: 'assess' } });
  assert.ok(p.includes('<results>') && p.includes('… 15 more rows') && p.includes('<data_answer>'));
  const o = formatOpinion('payroll', 'טקסט', 'he');
  assert.ok(o.startsWith('הערכת חשב/ת השכר:\nטקסט\n') && o.includes('אינה תחליף'));
  assert.equal(formatOpinion('cpa', '   '), '');
});
