// One table of every cheque the company wrote: Hashavshevet's cheques module (since 2025-10-09) and the Priority
// cheque file (the history before it, shared/priority_cheques.json) merged, one row per cheque, with the day the bank
// paid it. Owner 2026-11-11: "merge into one table the Priority and Hashavshevet cheques — a fixed Excel on the Drive
// that is updated all the time". The Finance API serves it at /cheques/all; Joya HQ keeps the fixed Google Sheet.
//
// Merge rule: the same cheque number AND amount (±0.01) on both sides is ONE row (source "both": Hashavshevet's
// fields, Priority's supplier account, payment number, withholding and invoices added). The same number with another
// amount stays two rows (a number can be reused). The bank day comes from the bank statement's cheque lines with that
// number and amount; a Priority-only cheque is "cleared" when the bank paid it, else "future" or "not_cleared" by its date.
// The cheque archive in Drive (chequeArchive.js, owner 2026-11-16) joins by the same key: a scanned cheque of a known row
// adds `imageId` / `image` to it; a scanned cheque in NEITHER source becomes a row of its own (source "archive": the bank
// paid it, payee = the archive's confirmed name with payeeSource = where the archive got it (image / image_handwriting =
// read from the picture, priority / journal = copied by number when filed), or payeeGuess; dueDate = the bank day — the
// only date the archive has).

const amountKey = (n) => (Math.round(Math.abs(Number(n) || 0) * 100) / 100).toFixed(2);
const key = (no, amount) => `${String(Number(no))}|${amountKey(amount)}`;
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/**
 * @param {object} p
 * @param {Array} p.hash      rows of the Finance API's /cheques (chequeRows): reference, payee, amount, dueDate, issueDate, originalDate, state, account, accountName, chequeId
 * @param {Array} p.priority  records of shared/priority_cheques.json
 * @param {Array} p.bank      the bank statement's cheque lines: { reference, amount (absolute), date }
 * @param {Array} [p.bank] the bank's cheque lines { reference, amount, date, source? } — Hashavshevet's bank page (default) and the uploaded bank file (source "bank_file")
 * @param {Array} [p.archive] records of the cheque archive (chequeArchive.js normalizeEntry): reference, amount, date, payee, fromImage, guess, imageId
 * @param {string} p.today    YYYY-MM-DD
 * @returns {{ rows: Array, counts: object, totals: object }}
 */
export function mergeCheques({ hash = [], priority = [], bank = [], archive = [], today }) {
  const imageUrl = (id) => (id ? `https://drive.google.com/file/d/${id}/view` : null);
  // number|amount → the earliest bank day and where it comes from (owner 2026-12-04: after a bank update some cheques
  // showed only the picture — Hashavshevet's bank page lags the bank; the uploaded bank file (bankSource "bank_file")
  // and a scanned picture (the bank paid it — "archive") count as paid too; "hashavshevet" wins on the same day)
  const RANK = { hashavshevet: 0, bank_file: 1, archive: 2 };
  const bankBy = new Map();
  const seen = (ref, amount, date, source) => {
    if (ref == null || !/^\d+$/.test(String(ref).trim()) || !date) return;
    const k = key(ref, amount);
    const cur = bankBy.get(k);
    if (!cur || date < cur.date || (date === cur.date && RANK[source] < RANK[cur.source])) bankBy.set(k, { date, source });
  };
  for (const b of bank) seen(b.reference, b.amount, b.date || null, b.source || "hashavshevet");
  for (const c of archive) if (c.imageId) seen(c.reference, c.amount, c.date || null, "archive");
  const paidOf = (k) => (k && bankBy.has(k) ? { bankDate: bankBy.get(k).date, bankSource: bankBy.get(k).source } : { bankDate: null, bankSource: null });
  // every Hashavshevet cheque is a row of its own (a cancelled cheque and its rewrite share the number and amount);
  // the first row with a number + amount is the one a Priority record joins
  const rows = [];
  const hashByKey = new Map();
  for (const c of hash) {
    const hasNo = c.reference != null && /^\d+$/.test(String(c.reference).trim());
    const k = hasNo ? key(c.reference, c.amount) : null;
    const row = {
      source: "hashavshevet", cheque: hasNo ? Number(c.reference) : null, payee: c.payee || c.accountName || null, amount: r2(c.amount), dueDate: c.dueDate || null,
      issueDate: c.issueDate || c.originalDate || null, state: c.state, ...paidOf(k), account: c.account || null, accountName: c.accountName || null, chequeId: c.chequeId ?? null,
      supplierAccount: null, priorityPayment: null, grossAmount: null, withholding: null, invoices: null, details: null,
    };
    rows.push(row);
    if (k && !hashByKey.has(k)) hashByKey.set(k, row);
  }
  const extra = [];
  for (const c of priority) {
    const invoices = (c.lines || []).map((l) => l.invoice).filter(Boolean).join(", ") || null;
    const p = { supplierAccount: c.supplierAccount || null, priorityPayment: c.payment, grossAmount: r2(c.amount), withholding: r2(c.withholding), invoices, details: c.details || null };
    const k = c.cheque == null ? null : key(c.cheque, c.net);
    const twin = k ? hashByKey.get(k) : null;
    if (twin && twin.source === "hashavshevet") {
      Object.assign(twin, p, { source: "both" });
      continue;
    }
    const paid = paidOf(k);
    const state = paid.bankDate ? "cleared" : c.chequeDate && today && c.chequeDate > today ? "future" : "not_cleared";
    extra.push({
      source: "priority", cheque: c.cheque ?? null, payee: c.supplier || null, amount: r2(c.net), dueDate: c.chequeDate || null, issueDate: c.payDate || null, state, ...paid,
      account: null, accountName: null, chequeId: null, ...p,
    });
  }
  // the archive: the picture joins the row with the same number and amount; a cheque in neither source is a row of its own
  const byKey = new Map(hashByKey);
  for (const x of extra) {
    const k = x.cheque == null ? null : key(x.cheque, x.amount);
    if (k && !byKey.has(k)) byKey.set(k, x);
  }
  const scanned = [];
  for (const c of archive) {
    if (c.reference == null || !c.imageId) continue;
    const k = key(c.reference, c.amount);
    const twin = byKey.get(k);
    if (twin) {
      if (!twin.imageId) Object.assign(twin, { imageId: c.imageId, image: imageUrl(c.imageId) });
      continue;
    }
    const row = {
      source: "archive", cheque: Number(c.reference), payee: c.payee || null, payeeSource: c.payee ? c.source : null, payeeGuess: !c.payee && c.guess ? c.guess : null, amount: r2(c.amount), dueDate: c.date || null,
      issueDate: null, state: "cleared", bankDate: c.date || null, bankSource: c.date ? "archive" : null, account: null, accountName: null, chequeId: null,
      supplierAccount: null, priorityPayment: null, grossAmount: null, withholding: null, invoices: null, details: null, imageId: c.imageId, image: imageUrl(c.imageId),
    };
    scanned.push(row);
    byKey.set(k, row);
  }
  const all = [...rows, ...extra, ...scanned].sort((a, b) => String(a.dueDate || "9999").localeCompare(String(b.dueDate || "9999")) || (a.cheque ?? 0) - (b.cheque ?? 0));
  const counts = { total: all.length, hashavshevet: 0, priority: 0, both: 0, archive: 0, bankPaid: 0, withImage: 0 };
  const totals = { amount: 0, future: 0, cleared: 0, not_cleared: 0 };
  for (const x of all) {
    counts[x.source] += 1;
    if (x.bankDate) counts.bankPaid += 1;
    if (x.imageId) counts.withImage += 1;
    totals.amount += x.amount;
    totals[x.state] = (totals[x.state] || 0) + x.amount;
  }
  for (const k of Object.keys(totals)) totals[k] = r2(totals[k]);
  return { rows: all, counts, totals };
}
