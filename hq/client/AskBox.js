// Ask in words — about the data, a list, a plan or a review — and see where every
// number came from. A proposed change (add a waiter, change a quantity, a reply
// draft) is shown as a preview and saved only when the user taps Apply.
//
// The answer is written by the AI runner (hq/runner) from calculations the hub
// ran with this user's access; those calculations are listed under the answer.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { createUseStyles, useTheme } from 'react-jss';
import { api, qs, ApiError } from './api.js';
import { useT, Term } from './i18n/index.js';
import { DataTable, Btn, Badge, Details, Pre, ErrorBox, fmtWhen, SourceLine, useJoyaStyles } from './ui.js';
import HistoryField, { useQuestionHistory } from './HistoryField.js';
import { useJoya } from './context.js';
import { splitAnswer, cellNumber, cellTone, floorMoney } from '../lib/answerTables.js';
import ChequeCards from './ChequeCards.js';
import TeamMap from './TeamMap.js';
import { toolLabel } from '../lib/requestMap.js';
import { errorKind, retryable } from '../lib/chatErrors.js';
import { sourcesLine } from '../lib/answerSources.js';

const useStyles = createUseStyles((theme) => ({
  box: { border: `1px solid ${theme.border}`, borderRadius: 10, padding: '0.7rem 0.85rem', background: theme.surface, marginBottom: '0.7rem' },
  head: { fontSize: '0.88rem', fontWeight: 650, marginBottom: '0.45rem' },
  q: { fontSize: '0.84rem', fontWeight: 600, marginTop: '0.6rem' },
  a: { fontSize: '0.86rem', lineHeight: 1.55, whiteSpace: 'pre-wrap', marginTop: '0.25rem' },
  tableWrap: { margin: '0.5rem 0 0.2rem' },
  // a cell the writer marked 🟢 / 🔴 (a real / expected bank balance, owner 2026-11-12); numbers align like the text
  // (owner 2026-11-04) — the table itself is ui.js DataTable since 2026-11-28 (wrapping cells, a card list when too wide)
  ok: { color: '#1e7b34', fontWeight: 600 },
  bad: { color: '#c0392b', fontWeight: 600 },
  table: {
    borderCollapse: 'collapse',
    width: '100%',
    fontSize: '0.8rem',
    '& th, & td': { padding: '0.35rem 0.55rem', borderBottom: `1px solid ${theme.border}`, textAlign: 'start' },
    '& th': { fontWeight: 650, background: theme.background, position: 'sticky', top: 0 },
    '& tr:last-child td': { borderBottom: 0 },
    '& td.num': { fontVariantNumeric: 'tabular-nums' },
    '& td.ok': { color: '#1e7b34', fontWeight: 600 },
    '& td.bad': { color: '#c0392b', fontWeight: 600 },
    '&[dir=rtl] th, &[dir=rtl] td': { textAlign: 'right' },
    '&[dir=ltr] th, &[dir=ltr] td': { textAlign: 'left' },
  },
  files: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.4rem', marginTop: '0.5rem', fontSize: '0.8rem' },
  fileBtn: {
    border: `1px solid ${theme.primary}`,
    borderRadius: 999,
    padding: '0.3rem 0.8rem',
    background: 'none',
    color: theme.primary,
    fontFamily: 'inherit',
    fontSize: '0.78rem',
    cursor: 'pointer',
    '&:disabled': { opacity: 0.5, cursor: 'default' },
  },
  meta: { fontSize: '0.7rem', color: theme.textSecondary, marginTop: '0.15rem' },
  warn: { fontSize: '0.75rem', color: '#d29922', marginTop: '0.3rem' },
  // the team badge under an answer (owner 2026-12-03): who answered and in which mode
  team: { fontSize: '0.7rem', color: theme.textSecondary, marginTop: '0.4rem', display: 'flex', gap: '0.4rem', flexWrap: 'wrap', alignItems: 'center' },
  teamWho: { border: `1px solid ${theme.border}`, borderRadius: '999px', padding: '0.05rem 0.5rem', fontWeight: 600 },
  prop: { border: `1px dashed ${theme.primary}`, borderRadius: 8, padding: '0.5rem 0.6rem', marginTop: '0.45rem', fontSize: '0.8rem' },
  propLine: { padding: '0.12rem 0' },
  form: { display: 'flex', gap: '0.45rem', alignItems: 'flex-end', marginTop: '0.4rem' },
  examples: { display: 'flex', flexWrap: 'wrap', gap: '0.3rem', marginTop: '0.35rem' },
  chip: { fontSize: '0.72rem', border: `1px solid ${theme.border}`, borderRadius: 999, padding: '0.15rem 0.5rem', background: 'none', color: theme.textSecondary, cursor: 'pointer', fontFamily: 'inherit' },
  // while the server works: three dots that blink one after the other, like WhatsApp's typing bubble (owner 2026-12-03)
  '@keyframes joyaTyping': { '0%, 60%, 100%': { opacity: 0.25, transform: 'translateY(0)' }, '30%': { opacity: 1, transform: 'translateY(-3px)' } },
  typing: { display: 'inline-flex', alignItems: 'center', gap: 5, marginTop: '0.45rem', padding: '9px 13px', borderRadius: 16, background: theme.surface, border: `1px solid ${theme.border}` },
  progress: { fontSize: '0.8rem', marginTop: '0.35rem', display: 'grid', gap: '0.2rem', color: theme.textSecondary },
  // the clarification's tappable answers and the CEO's assumptions (owner 2026-12-31): one tap sends the reply / the changed question
  choices: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.35rem', marginTop: '0.45rem', fontSize: '0.78rem' },
  choice: { border: `1px solid ${theme.primary}`, borderRadius: 999, padding: '0.25rem 0.7rem', background: 'none', color: theme.primary, fontFamily: 'inherit', fontSize: '0.78rem', cursor: 'pointer', '&:disabled': { opacity: 0.5, cursor: 'default' } },
  assumed: { display: 'inline-flex', alignItems: 'center', gap: '0.3rem', border: `1px solid ${theme.border}`, borderRadius: 999, padding: '0.15rem 0.55rem', color: theme.textSecondary, '& button': { border: 0, background: 'none', color: theme.primary, cursor: 'pointer', fontFamily: 'inherit', fontSize: '0.76rem', padding: 0 } },
  // the thumbs under an answer (owner 2026-12-31) and the one-line reason of a 👎
  fb: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.35rem', marginTop: '0.45rem', fontSize: '0.74rem', color: theme.textSecondary },
  fbBtn: { border: `1px solid ${theme.border}`, borderRadius: 999, width: 30, height: 26, background: 'none', cursor: 'pointer', fontSize: '0.85rem', lineHeight: 1, color: theme.text, '&[data-on=true]': { borderColor: theme.primary, background: 'rgba(127,127,127,0.12)' }, '&:disabled': { opacity: 0.5, cursor: 'default' } },
  fbInput: { flex: '1 1 160px', minWidth: 0, border: `1px solid ${theme.border}`, borderRadius: 8, padding: '0.25rem 0.5rem', background: theme.surface, color: theme.text, fontFamily: 'inherit', fontSize: '0.78rem' },
  sources: { fontSize: '0.7rem', color: theme.textSecondary, marginTop: '0.35rem' },
  // a failed request in the user's words, with the raw error behind "details"
  failed: { border: '1px solid #c0392b', borderRadius: 8, padding: '0.5rem 0.65rem', marginTop: '0.35rem', fontSize: '0.82rem', lineHeight: 1.5, '& details': { marginTop: '0.3rem', fontSize: '0.72rem', color: theme.textSecondary }, '& summary': { cursor: 'pointer' } },
  progressRow: { display: 'flex', alignItems: 'center', gap: '0.6rem', marginTop: '0.15rem' },
  typingDot: {
    width: 7, height: 7, borderRadius: '50%', background: theme.textSecondary, opacity: 0.25,
    animation: '$joyaTyping 1.3s infinite ease-in-out',
    '&:nth-child(2)': { animationDelay: '0.2s' },
    '&:nth-child(3)': { animationDelay: '0.4s' },
    '@media (prefers-reduced-motion: reduce)': { animation: 'none', opacity: 0.6 },
  },
}));

function ProposalPreview({ p, classes }) {
  const { t } = useT();
  const { roleName } = useJoya();
  if (!p) return null;
  if (p.type === 'TEAM_RULE') {
    const area = (a) => t(`joya.ask.rule.area.${a || 'ALL'}`);
    return (
      <>
        <div className={classes.propLine}>
          {t(`joya.ask.rule.${p.op}`)} <Term>{area(p.rule?.area)}</Term>
        </div>
        {p.before && p.op === 'edit' ? (
          <div className={classes.meta} dir="auto">
            {t('joya.ask.rule.before')} {p.before.text}
          </div>
        ) : null}
        <div className={classes.propLine} dir="auto" style={p.op === 'remove' ? { textDecoration: 'line-through' } : null}>
          {p.rule?.text}
        </div>
      </>
    );
  }
  if (p.type === 'PAYMENT_OPS') {
    // planned bank transfers: the server writes each line (services/payments.js previewLine)
    return (
      <>
        {p.company ? (
          <div className={classes.meta} dir="auto">
            {p.company}
          </div>
        ) : null}
        {(p.preview || []).map((o, i) => (
          <div key={i} className={classes.propLine} dir="auto" style={o.op === 'cancel' ? { textDecoration: 'line-through' } : null}>
            {o.text}
          </div>
        ))}
      </>
    );
  }
  const lines = p.preview || [];
  return (
    <>
      {p.note ? <div className={classes.meta}>{t('joya.ask.whatIfNote')}</div> : null}
      {lines.map((o, i) => (
        <div key={i} className={classes.propLine}>
          {p.type === 'ORDER_OPS' ? (
            <>
              {t(`joya.ask.op.${o.op}`)} <bdi dir="auto">{o.name}</bdi>
              {o.qty != null ? (
                <>
                  {' '}
                  <Term>{o.before != null ? `${o.before} → ` : ''}{o.qty}{o.unit ? ` ${o.unit}` : ''}</Term>
                </>
              ) : null}
            </>
          ) : (
            <>
              {t(`joya.ask.op.${o.op}`)} <Term>{o.date}</Term> · {o.shiftCode} · {roleName(o.roleCode)}{' '}
              {o.headcount != null ? <Term>{o.before?.headcount != null || typeof o.before === 'number' ? `${o.before?.headcount ?? o.before} → ` : ''}{o.headcount}</Term> : null}
              {o.start ? <Term> {String(o.start).slice(0, 5)}–{String(o.end).slice(0, 5)}</Term> : null}
            </>
          )}
        </div>
      ))}
    </>
  );
}

/** The answer text with its tables (see lib/answerTables.js) as table components, each with an Excel download. */
function AnswerBody({ r, classes }) {
  const { t, dir } = useT();
  const blocks = useMemo(() => splitAnswer(floorMoney(r.answer)), [r.answer]);
  return blocks.map((b, i) =>
    b.type === 'text' ? (
      <div key={i} className={classes.a} dir="auto">
        {b.text}
      </div>
    ) : (
      <div key={i}>
        {/* wraps its cells; a table still wider than the chat becomes a card list (ui.js DataTable, owner 2026-11-28) */}
        <DataTable
          dir={dir}
          className={classes.tableWrap}
          tools={{ title: r.question, xlsxHref: `/api/joya/ai/requests/${r.id}/tables/${b.index}.xlsx` }}
          head={b.header}
          rows={b.rows.map((row, j) => ({
            key: j,
            cells: row.map((c) => {
              const tone = cellTone(c);
              const text = tone ? tone.text : c;
              const num = cellNumber(text);
              return { node: num ? <Term>{text}</Term> : text, num, className: tone?.tone ? classes[tone.tone] : undefined };
            }),
          }))}
        />
      </div>
    ),
  );
}

/** A file download as a button: the file is fetched first, so an error is shown here and not saved as a file. */
function FileButton({ href, label, classes }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const click = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(href, { credentials: 'same-origin' });
      if (!res.ok) throw new ApiError(res.status, await res.json().catch(() => null));
      const name = decodeURIComponent((res.headers.get('content-disposition') || '').match(/filename\*=UTF-8''([^;]+)/i)?.[1] || 'file.xlsx');
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <button type="button" className={classes.fileBtn} onClick={click} disabled={busy}>
        ⬇ {busy ? t('joya.ask.downloading') : label}
      </button>
      {error ? <span className={classes.warn}>{error.message}</span> : null}
    </>
  );
}

// the file that went with the question (owner 2026-12-02: "an indication and the file name that it is uploaded with the request")
const useAttachedStyles = createUseStyles((theme) => ({
  attached: { display: 'inline-flex', alignItems: 'center', flexWrap: 'wrap', gap: '0.35rem', fontSize: '0.76rem', fontWeight: 400, padding: '0.15rem 0.55rem', marginTop: '0.3rem', borderRadius: 999, background: theme.surface, border: `1px solid ${theme.border}`, color: theme.textSecondary, '& b': { color: theme.text, fontWeight: 600, overflowWrap: 'anywhere' } },
}));
/** The file that was attached to the question (meta.attachment: name, kind, bytes, pages / sheets, cut) — shown under the question text, in the chat's question card too. */
export function AttachedFile({ a }) {
  const theme = useTheme();
  const classes = useAttachedStyles(theme);
  const { t } = useT();
  if (!a?.name) return null;
  const size = a.bytes >= 1048576 ? `${(a.bytes / 1048576).toFixed(1)} MB` : a.bytes >= 1024 ? `${Math.round(a.bytes / 1024)} KB` : a.bytes ? `${a.bytes} B` : '';
  const parts = [String(a.kind || '').toUpperCase(), size, a.pages ? t('joya.ask.attachedPages', { n: a.pages }) : a.sheets ? t('joya.ask.attachedSheets', { n: a.sheets }) : ''].filter(Boolean);
  return (
    <div className={classes.attached} dir="auto" title={t('joya.ask.attached')}>
      <span aria-hidden="true">📎</span>
      <span>{t('joya.ask.attached')}:</span>
      <b>{a.name}</b>
      {parts.length ? <span>(<Term>{parts.join(' · ')}</Term>)</span> : null}
      {a.cut ? <span>· {t('joya.ask.attachedCut')}</span> : null}
    </div>
  );
}

/** A file answer: the Google Sheet the system made in the owner's Drive folder (meta.file), or why it could not. */
// who answered (owner 2026-12-03, the AI team): the member's badge and the mode; a tooltip names the model steps and the cost.
// The team is invisible otherwise — the question's words chose the member (lib/teamRouter.js).
/**
 * The legal writer's document (owner 2026-12-05): the Google Doc in Drive, Word / PDF through the server, and the button that switches
 * the chat to work directly with the writer on it (onWorkOn; `working` = the chat already works on this document).
 */
function LegalDocument({ r, classes, onWorkOn = null, working = false }) {
  const { t } = useT();
  const d = r.meta?.document;
  if (!d?.id) return null;
  const draft = r.meta?.team?.draft;
  return (
    <div className={classes.files}>
      <span dir="auto">
        📝 {d.title || d.name}
        {d.version ? ` · ${t('joya.ask.doc.version', { n: d.version })}` : ''}
        {draft && !draft.changed ? ` · ${t('joya.ask.doc.unchanged')}` : ''}
      </span>
      <a className={classes.fileBtn} href={d.url} target="_blank" rel="noopener noreferrer">
        {t('joya.ask.doc.open')}
      </a>
      <a className={classes.fileBtn} href={`/api/joya/ai/requests/${r.id}/document.docx`}>
        {t('joya.ask.doc.word')}
      </a>
      <a className={classes.fileBtn} href={`/api/joya/ai/requests/${r.id}/document.pdf`}>
        {t('joya.ask.doc.pdf')}
      </a>
      {onWorkOn ? (
        <button type="button" className={classes.fileBtn} disabled={working} onClick={() => onWorkOn({ requestId: r.id, docId: d.id, title: d.title || d.name })}>
          {working ? t('joya.ask.doc.working') : t('joya.ask.doc.work')}
        </button>
      ) : null}
      {draft?.error ? <span className={classes.warn}>⚠ {draft.error}</span> : null}
    </div>
  );
}

function TeamBadge({ r, classes }) {
  const { t } = useT();
  const team = r.meta?.team;
  if (!team?.role) return null;
  const models = Array.isArray(r.meta?.models) ? r.meta.models : [];
  const list = models.map((m) => `${t(`joya.team.step.${m.step}`)}: ${m.model || '?'}${m.costUsd != null ? ` ($${Number(m.costUsd).toFixed(3)})` : ''}`).join(' · ');
  const who = team.badge || t(`joya.team.role.${team.role}`);
  return (
    <div className={classes.team} title={list ? t('joya.ask.team.models', { list }) : undefined}>
      <span className={classes.teamWho}>{t('joya.ask.team.by', { who })}</span>
      <span>{t(`joya.ask.team.mode.${team.mode || 'data'}`)}</span>
      {team.adviser ? <span>{t('joya.ask.team.adviser', { who: team.adviserBadge || t(`joya.team.role.${team.adviser}`) })}</span> : null}
      {team.rounds > 1 ? <span>{t('joya.ask.team.rounds', { n: team.rounds })}</span> : null}
      {team.direct ? <span>{t('joya.ask.team.direct')}</span> : null}
      {team.wanted ? <span>{t('joya.ask.team.wanted', { who: t(`joya.team.role.${team.wanted}`) })}</span> : null}
      {team.capped ? <span>{t('joya.ask.team.capped')}</span> : null}
      {team.reuse?.length ? <span>{t('joya.ask.team.reuse')}</span> : null}
      {team.fast ? <span>{t('joya.ask.team.fast')}</span> : null}
      {team.autoFile ? <span>{t('joya.ask.team.autoFile')}</span> : null}
    </div>
  );
}

function SheetFile({ r, classes }) {
  const { t } = useT();
  const f = r.meta?.file;
  const e = r.meta?.fileError;
  if (!f && !e) return null;
  if (!f) return <div className={classes.warn}>⚠ {t('joya.ask.file.sheetFailed')} {e.message}</div>;
  return (
    <div className={classes.files}>
      <a className={classes.fileBtn} href={f.url} target="_blank" rel="noopener noreferrer">
        📄 {t(f.fixed ? 'joya.ask.file.fixedSheet' : 'joya.ask.file.sheet')}
      </a>
      <span dir="auto">
        {f.name} · {t('joya.ask.file.sheetRows', { rows: f.rows })}
        {f.tabs?.length > 1 ? ` · ${f.tabs.map((x) => `${x.name} (${x.rows})`).join(', ')}` : ''}
        {f.fixed && f.updatedAt ? ` · ${t('joya.ask.file.updatedAt', { at: new Date(f.updatedAt).toLocaleString(undefined, { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) })}` : ''}
      </span>
    </div>
  );
}

/** The payroll files of a payroll_files calc: per location, the payslip Excel and the payroll-software file. */
// the payroll files (owner 2026-12-05: "export it to the drive only and provide the link"): the links to the files in the Drive folder
function PayrollFiles({ r, classes }) {
  const { t } = useT();
  const rows = (r.calcs || []).filter((c) => c.calc === 'payroll_files').flatMap((c) => c.result?.files || []);
  return rows
    .filter((f) => f.drive || f.downloads)
    .map((f) => (
      <div key={`${f.locationId}-${f.month}`} className={classes.files}>
        <span dir="auto">
          {f.location} · <Term>{f.month}</Term>
        </span>
        {f.drive
          ? ['tlush', 'import'].filter((k) => f.drive[k]).map((k) => (
              <a key={k} className={classes.fileBtn} href={f.drive[k].url} target="_blank" rel="noopener noreferrer" title={f.drive[k].name}>
                {t(`joya.ask.file.${k}`)} · Drive
              </a>
            ))
          : [<FileButton key="t" href={f.downloads.tlush} label={t('joya.ask.file.tlush')} classes={classes} />, <FileButton key="i" href={f.downloads.import} label={t('joya.ask.file.import')} classes={classes} />]}
      </div>
    ));
}

/** The court cases of a legal_case / legal_document calc: the case's page in Joya and the PDFs of its verdict and last decision. */
function LegalFiles({ r, classes }) {
  const { t } = useT();
  const cases = (r.calcs || []).filter((c) => c.calc === 'legal_case').flatMap((c) => c.result?.cases || []);
  const papers = (r.calcs || []).filter((c) => c.calc === 'legal_document' && c.result?.paper).map((c) => c.result.paper);
  const seen = new Set(cases.map((x) => x.number));
  const pdf = (href, label) => (
    <a className={classes.fileBtn} href={href} target="_blank" rel="noopener noreferrer">
      {label}
    </a>
  );
  return (
    <>
      {cases.map((x) => (
        <div key={x.number} className={classes.files}>
          <span dir="auto">
            {x.name} · <Term>{x.number}</Term>
          </span>
          <a className={classes.fileBtn} href={x.page}>
            {t('joya.ask.file.legalCase')}
          </a>
          {x.verdict?.links ? pdf(x.verdict.links.open, t('joya.ask.file.legalVerdict')) : null}
          {x.lastDecision?.links && x.lastDecision.documentID !== x.verdict?.documentID ? pdf(x.lastDecision.links.open, t('joya.ask.file.legalDecision')) : null}
        </div>
      ))}
      {papers
        .filter((p) => !seen.has(p.case))
        .map((p) => (
          <div key={p.documentID} className={classes.files}>
            <span dir="auto">
              {p.caseName} · <Term>{p.case}</Term>
            </span>
            <a className={classes.fileBtn} href={p.page}>
              {t('joya.ask.file.legalCase')}
            </a>
          </div>
        ))}
    </>
  );
}

// The invoice archive in Drive (drive_invoices, owner 2026-12-03): a button to the archive page at the answer's level, and
// one button per file when the answer lists a few (the PDF opens through Joya; the text never carries the links).
function InvoiceFiles({ r, classes }) {
  const { t } = useT();
  const calcs = (r.calcs || []).filter((c) => c.calc === 'drive_invoices' && c.result?.available !== false && c.result?.page);
  return calcs.map((c, i) => {
    const rows = (c.result.rows || []).filter((x) => x.links?.open).slice(0, 8);
    return (
      <div key={i} className={classes.files}>
        <a className={classes.fileBtn} href={c.result.page}>
          {t('joya.ask.file.invoicesPage')}
        </a>
        {rows.map((x) => (
          <a key={x.links.open} className={classes.fileBtn} href={x.links.open} target="_blank" rel="noopener noreferrer" title={`${x.party} · ${x.date}`}>
            {t('joya.ask.file.invoice', { number: x.number })}
          </a>
        ))}
      </div>
    );
  });
}

/** A supplier invoice tracking answer (owner 2026-12-03): per company, a button to the tracking page with the period. */
function InvoiceTrackingPage({ r, classes }) {
  const { t } = useT();
  const calcs = (r.calcs || []).filter((c) => c.calc === 'invoice_tracking' && c.result?.companies?.length);
  const seen = new Set();
  return calcs.flatMap((c) =>
    (c.result.companies || [])
      .filter((x) => x.available !== false && x.page && x.companyKey && !seen.has(x.companyKey) && seen.add(x.companyKey))
      .map((x) => (
        <div key={x.companyKey} className={classes.files}>
          <span dir="auto">{x.company}</span>
          <a className={classes.fileBtn} href={x.page}>
            {t('joya.ask.file.trackingPage')}
          </a>
        </div>
      )),
  );
}

// Answers that open a dedicated tool/page instead of carrying the data: the bank reconciliation report. toolHref returns
// the page route of such an answer (the first company's), else null. The Excel and the Drive Google Sheet are made ON the
// tool now (owner 2026-11-24), not in the chat. The future cheques (שקלפ) and the bank moves no longer jump: the user
// picks the page or the chat BEFORE the answer (PageChoice, owner 2026-11-28), so a chat answer stays in the chat.
const openedTools = new Set(); // answer ids already opened as a tool this session — open once, not again on re-render
function toolHref(r) {
  const calcs = r?.calcs || [];
  const recon = calcs.find((c) => c.calc === 'bank_recon_report');
  const page = recon && (recon.result?.companies || []).find((x) => x.downloads)?.downloads?.page;
  if (page) return page;
  // a statement compare (השוואת כרטסת) opens the התאמת כרטסות page of this answer (owner 2026-12-02)
  const st = statementReconCompanies(r)[0];
  return st ? statementReconPath(r, st) : null;
}
const statementReconCompanies = (r) => (r?.calcs || []).filter((c) => c.calc === 'statement_compare' && c.result).flatMap((c) => c.result.companies || []).filter((x) => x && x.available !== false && !x.ambiguous && x.counts);
const statementReconPath = (r, x) => `/accounting/statement-recon?request=${r.id}${x.companyKey ? `&company=${encodeURIComponent(x.companyKey)}` : ''}`;

/** A statement compare answer: per company, a button that (re)opens the התאמת כרטסות page of this question (owner 2026-12-02). */
function StatementReconPage({ r, classes }) {
  const { t } = useT();
  return statementReconCompanies(r).map((x) => (
    <div key={x.companyKey || x.company} className={classes.files}>
      <span dir="auto">
        {x.company} · {x.theirs?.party || x.account?.name || ''}{x.period?.from ? <> · <Term>{x.period.from}</Term>–<Term>{x.period.to}</Term></> : null}
      </span>
      <a className={classes.fileBtn} href={statementReconPath(r, x)}>
        {t('joya.ask.file.statementReconPage')}
      </a>
    </div>
  ));
}

/** The bank reconciliation report of a bank_recon_report calc: per company, a button that OPENS the report page (the tool). */
function BankReconFiles({ r, classes }) {
  const { t } = useT();
  const rows = (r.calcs || []).filter((c) => c.calc === 'bank_recon_report').flatMap((c) => c.result?.companies || []);
  return rows
    .filter((x) => x.downloads)
    .map((x) => (
      <div key={`${x.companyKey}-${x.account?.key}-${x.from}`} className={classes.files}>
        <span dir="auto">
          {x.company} · {x.account?.name} · <Term>{x.from}</Term>–<Term>{x.to}</Term>
          {x.filter?.label ? ` · ${x.filter.label}` : ''}
        </span>
        <a className={classes.fileBtn} href={x.downloads.page}>
          {t('joya.ask.file.bankReconPage')}
        </a>
      </div>
    ));
}

/** A future-cheques answer (calc cheques, state future): the button to the שקלפ page of that company and month (owner 2026-11-22). */
function ChequesPage({ r, classes }) {
  const { t } = useT();
  const calcs = (r.calcs || []).filter((c) => c.calc === 'cheques' && c.params?.state === 'future' && c.result?.companies?.length);
  const seen = new Set();
  return calcs.flatMap((c) =>
    (c.result.companies || [])
      .filter((x) => x.available !== false && x.companyKey && !seen.has(x.companyKey) && seen.add(x.companyKey))
      .map((x) => {
        const month = String(c.result.params?.from || c.params?.from || '').slice(0, 7);
        return (
          <div key={x.companyKey} className={classes.files}>
            <span dir="auto">{x.company}</span>
            <a className={classes.fileBtn} href={`/cheques?company=${encodeURIComponent(x.companyKey)}${/^\d{4}-\d{2}$/.test(month) ? `&month=${month}` : ''}`}>
              {t('joya.ask.file.chequesPage')}
            </a>
          </div>
        );
      }),
  );
}

/**
 * A question with a page of its own (meta.choice, owner 2026-11-28: שקלפ or the bank moves): the answer is two links — the
 * page, or "show it here in the chat" (the same question again, answered the normal way).
 */
// the tool the CEO chose (owner 2026-12-05): the answer was computed as usual, and the page with the full view is one click away
function ToolLink({ r, classes }) {
  const { t, lang } = useT();
  const navigate = useNavigate();
  const tool = r.meta?.team?.tool;
  if (!tool?.path) return null;
  const label = tool.label || toolLabel(tool.path, lang) || tool.path;
  return (
    <div className={classes.files}>
      <a className={classes.fileBtn} href={tool.path} onClick={(e) => { e.preventDefault(); navigate(tool.path); }}>
        {t('joya.ask.tool.open', { name: label })}
      </a>
    </div>
  );
}

function PageChoice({ r, classes, onHere }) {
  const { t } = useT();
  const navigate = useNavigate();
  const [sent, setSent] = useState(false);
  const ch = r.meta?.choice;
  if (!ch) return null;
  return (
    <div className={classes.files}>
      <span>{t('joya.ask.choice.lead')}</span>
      <a className={classes.fileBtn} href={ch.path} onClick={(e) => { e.preventDefault(); navigate(ch.path); }}>
        {t(`joya.ask.choice.${ch.kind}`)}
      </a>
      <button type="button" className={classes.fileBtn} disabled={sent || !onHere} onClick={() => { setSent(true); onHere(); }}>
        {t('joya.ask.choice.here')}
      </button>
    </div>
  );
}

/** The answer to one question: the text, how it was calculated, and a proposed change. head = show the question and time. */
/**
 * What the runner has done so far and what is left (meta.progress, owner 2026-12-26), with the stop button: a click asks the hub to halt;
 * the runner sees it within seconds and answers with what was done. Shown under the typing dots while the request is THINKING.
 */
function Progress({ r, classes, onHalt }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  // the seconds since the question was sent, ticking from the first second (owner 2026-12-31: the first 10–20 s showed only three dots
  // and a tooltip that promised "less than a minute")
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const p = r.meta?.progress;
  const halting = !!r.meta?.halt;
  const started = r.createdAt ? new Date(r.createdAt).getTime() : null;
  const secs = started ? Math.max(0, Math.round((now - started) / 1000)) : p?.elapsedMs != null ? Math.round(p.elapsedMs / 1000) : null;
  const stop = async () => {
    setBusy(true);
    try {
      await api(`/joya/ai/requests/${r.id}/halt`, { method: 'POST' });
      onHalt?.();
    } catch {
      setBusy(false);
    }
  };
  return (
    <div className={classes.progress} dir="auto">
      {!p?.done?.length && !p?.left?.length ? <div>{t('joya.ask.working')}</div> : null}
      {p?.done?.length ? <div><b>{t('joya.ask.progress.done')}:</b> {p.done.join(' · ')}</div> : null}
      {p?.left?.length ? <div><b>{t('joya.ask.progress.left')}:</b> {p.left.join(' · ')}{p.note ? ` — ${p.note}` : ''}</div> : null}
      <div className={classes.progressRow}>
        {secs != null ? <span className={classes.meta}>{t('joya.ask.progress.secs', { n: secs })}</span> : null}
        <button type="button" className={classes.fileBtn} disabled={busy || halting} onClick={stop}>
          {halting ? t('joya.ask.halting') : t('joya.ask.halt')}
        </button>
      </div>
    </div>
  );
}

/**
 * A failed request in the user's words (owner 2026-12-31): the kind of failure (lib/chatErrors.js), a "send again" button (the same
 * question as a new question of the chat), and the raw error behind "details" for the admin.
 */
function FailedBox({ r, classes, onRetry }) {
  const { t } = useT();
  const kind = errorKind(r.error);
  return (
    <div className={classes.failed} dir="auto" role="alert">
      <div>⚠ {t(`joya.ask.err.${kind}`)}</div>
      {onRetry && retryable(kind) ? (
        <button type="button" className={classes.fileBtn} style={{ marginTop: '0.35rem' }} onClick={onRetry}>
          ↻ {t('joya.ask.retry')}
        </button>
      ) : null}
      {r.error ? (
        <details>
          <summary>{t('joya.ask.err.details')}</summary>
          <bdi dir="ltr">{r.error}</bdi>
        </details>
      ) : null}
    </div>
  );
}

/** The CEO's clarification with tappable answers (owner 2026-12-31): a tap sends the option as the user's reply. */
function ClarifyOptions({ r, classes, onSend }) {
  const { t } = useT();
  const [sent, setSent] = useState(null);
  const team = r.meta?.team;
  if (team?.mode !== 'clarify' || !team.options?.length || !onSend) return null;
  return (
    <div className={classes.choices} dir="auto">
      <span>{t('joya.ask.clarify.pick')}</span>
      {team.options.map((o) => (
        <button key={o} type="button" className={classes.choice} disabled={sent != null} onClick={() => { setSent(o); onSend(o); }}>
          {o}
        </button>
      ))}
    </div>
  );
}

/** What the CEO assumed (period, scope, report variant…), each with its alternatives: a tap asks the same question with the other value. */
function Assumptions({ r, classes, onSend }) {
  const { t } = useT();
  const list = r.meta?.team?.assumed;
  if (!Array.isArray(list) || !list.length) return null;
  return (
    <div className={classes.choices} dir="auto">
      <span>{t('joya.ask.assumed.lead')}</span>
      {list.map((a, i) => (
        <span key={i} className={classes.assumed}>
          <span>{t(`joya.ask.assumed.what.${a.what || 'other'}`)}: {a.value}</span>
          {onSend && a.alternatives?.length ? (
            <>
              <span>·</span>
              {a.alternatives.map((alt) => (
                <button key={alt} type="button" onClick={() => onSend(`${r.question} — ${alt}`)} title={t('joya.ask.assumed.change')}>
                  {alt}
                </button>
              ))}
            </>
          ) : null}
        </span>
      ))}
    </div>
  );
}

/** 👍 / 👎 under an answer (owner 2026-12-31), the 👎 with a one-line reason; kept on the request, listed on the System page. */
function Feedback({ r, classes, onChanged }) {
  const { t } = useT();
  const fb = r.meta?.feedback || null;
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const vote = async (v, why = null) => {
    setBusy(true);
    setErr(null);
    try {
      await api(`/ai/requests/${r.id}/feedback`, { method: 'POST', body: { vote: v, reason: why } });
      setOpen(false);
      setReason('');
      onChanged?.('feedback');
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={classes.fb} dir="auto">
      <span>{t('joya.ask.feedback.lead')}</span>
      <button type="button" className={classes.fbBtn} data-on={fb?.vote === 'up'} disabled={busy} aria-label={t('joya.ask.feedback.up')} title={t('joya.ask.feedback.up')} onClick={() => vote(fb?.vote === 'up' ? null : 'up')}>
        👍
      </button>
      <button type="button" className={classes.fbBtn} data-on={fb?.vote === 'down'} disabled={busy} aria-label={t('joya.ask.feedback.down')} title={t('joya.ask.feedback.down')} onClick={() => (fb?.vote === 'down' ? vote(null) : setOpen((o) => !o))}>
        👎
      </button>
      {fb?.vote === 'down' && fb.reason ? <span>· {fb.reason}</span> : null}
      {fb?.vote ? <span>· {t('joya.ask.feedback.thanks')}</span> : null}
      {open ? (
        <>
          <input className={classes.fbInput} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('joya.ask.feedback.why')} maxLength={300} onKeyDown={(e) => e.key === 'Enter' && vote('down', reason)} />
          <button type="button" className={classes.fileBtn} disabled={busy} onClick={() => vote('down', reason)}>
            {t('joya.ask.feedback.send')}
          </button>
        </>
      ) : null}
      {err ? <span className={classes.warn}>{err.message}</span> : null}
    </div>
  );
}

/** The sources of the answer and the period of their data, in the user's words (owner 2026-12-31). */
function SourcesFooter({ r, classes }) {
  const { t, lang } = useT();
  const line = sourcesLine(r.calcs || [], lang);
  if (!line) return null;
  return (
    <div className={classes.sources} dir="auto">
      📊 {t('joya.ask.sources')} {line}
    </div>
  );
}

export function Answer({ r, onChanged, onAskHere = null, head = true, onWorkOn = null, workingOn = null, onRetry = null, onSend = null }) {
  const theme = useTheme();
  const classes = useStyles(theme);
  const { t } = useT();
  const navigate = useNavigate();
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  // a bank-reco / שקלפ answer opens its tool directly (owner 2026-11-24). Only a FRESH answer (just asked) and once —
  // viewing the chat history or re-rendering never navigates.
  useEffect(() => {
    if (r.status !== 'ANSWERED' || openedTools.has(r.id)) return;
    const href = toolHref(r);
    if (!href) return;
    const fresh = r.createdAt && Date.now() - new Date(r.createdAt).getTime() < 90000;
    if (!fresh) return;
    openedTools.add(r.id);
    navigate(href);
  }, [r.id, r.status]); // eslint-disable-line react-hooks/exhaustive-deps
  const act = async (what) => {
    setBusy(true);
    setErr(null);
    try {
      const out = await api(`/ai/requests/${r.id}/${what}`, { method: 'POST', body: {} });
      onChanged?.(what, out);
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  const unverified = r.meta?.unverifiedNumbers || [];
  return (
    <div>
      {head && (
        <>
          <div className={classes.q} dir="auto">
            {r.question}
          </div>
          <AttachedFile a={r.meta?.attachment} />
          <div className={classes.meta}>
            <Term>{fmtWhen(r.createdAt)}</Term>
          </div>
        </>
      )}
      {r.status === 'THINKING' && (
        <>
          <div className={classes.typing} role="status" aria-label={t('joya.ask.thinking')} title={t('joya.ask.thinking')}>
            <span className={classes.typingDot} />
            <span className={classes.typingDot} />
            <span className={classes.typingDot} />
          </div>
          <Progress r={r} classes={classes} onHalt={onChanged} />
        </>
      )}
      {r.status === 'ANSWERED' && (r.meta?.halted || r.meta?.timedOut) ? <div className={classes.warn}>{t(r.meta.halted ? 'joya.ask.halted' : 'joya.ask.timedOut')}</div> : null}
      {r.status === 'FAILED' && <FailedBox r={r} classes={classes} onRetry={onRetry} />}
      {r.status === 'ANSWERED' && (
        <>
          <PageChoice r={r} classes={classes} onHere={onAskHere} />
          <AnswerBody r={r} classes={classes} />
          <ClarifyOptions r={r} classes={classes} onSend={onSend} />
          <SheetFile r={r} classes={classes} />
          <PayrollFiles r={r} classes={classes} />
          <LegalDocument r={r} classes={classes} onWorkOn={onWorkOn} working={!!workingOn && workingOn === r.meta?.document?.id} />
      <BankReconFiles r={r} classes={classes} />
      <StatementReconPage r={r} classes={classes} />
      <ChequesPage r={r} classes={classes} />
      <LegalFiles r={r} classes={classes} />
      <InvoiceFiles r={r} classes={classes} />
      <InvoiceTrackingPage r={r} classes={classes} />
      <ChequeCards r={r} />
          {r.meta?.teamMap ? <TeamMap /> : null}
          <ToolLink r={r} classes={classes} />
          <Assumptions r={r} classes={classes} onSend={onSend} />
          <SourcesFooter r={r} classes={classes} />
          <TeamBadge r={r} classes={classes} />
          {r.meta?.team?.mode !== 'clarify' && !r.meta?.choice && !r.meta?.teamMap && !r.meta?.requestMap ? <Feedback r={r} classes={classes} onChanged={onChanged} /> : null}
          {unverified.length ? (
            <div className={classes.warn}>
              ⚠ {t('joya.ask.unverified')} <Term>{unverified.join(', ')}</Term>
            </div>
          ) : null}
        </>
      )}
      {r.calcs?.length ? (
        <Details summary={t('joya.ask.howCalculated', { count: r.calcs.length })}>
          {r.calcs.map((c, i) => (
            <div key={i} style={{ marginTop: '0.35rem' }}>
              <Badge tone={c.error ? 'bad' : 'info'}>
                <Term>{c.calc}</Term>
              </Badge>
              {c.result ? <SourceLine source={typeof c.result.source === 'string' ? c.result.source : Object.values(c.result.source || c.result.sources || {}).join(' · ')} period={c.result.period} /> : null}
              {c.error ? <div className={classes.warn}>{c.error}</div> : null}
              <Details summary={t('joya.ask.rawNumbers')}>
                <Pre>{{ params: c.params, result: c.result }}</Pre>
              </Details>
            </div>
          ))}
        </Details>
      ) : null}
      {r.proposal && (
        <div className={classes.prop}>
          <div style={{ fontWeight: 650, marginBottom: '0.25rem' }}>
            {t('joya.ask.proposal')}{' '}
            {r.proposalStatus !== 'PENDING' ? <Badge tone={r.proposalStatus === 'APPLIED' ? 'ok' : 'muted'}>{t(`joya.ask.ps.${r.proposalStatus}`)}</Badge> : null}
          </div>
          <ProposalPreview p={r.proposal} classes={classes} />
          {r.proposalStatus === 'PENDING' && r.status === 'ANSWERED' && (
            <div style={{ display: 'flex', gap: '0.4rem', marginTop: '0.45rem' }}>
              <Btn kind="primary" small disabled={busy} onClick={() => act('apply')}>
                {t('joya.ask.apply')}
              </Btn>
              <Btn small disabled={busy} onClick={() => act('discard')}>
                {t('joya.ask.discard')}
              </Btn>
            </div>
          )}
          <ErrorBox error={err} />
        </div>
      )}
    </div>
  );
}

/**
 * @param {object} p
 * @param {'GENERAL'|'ORDER_LIST'|'STAFFING_PLAN'|'AREA'} p.contextKind
 * @param {number} [p.contextId]
 * @param {number} [p.locationId]
 * @param {string[]} [p.examples]   example questions (translated), shown as buttons
 * @param {string[]} [p.suggestions]  the context's fixed questions — they feed the field's grey completion after the user's own history
 * @param {(what, out) => void} [p.onApplied]  called after Apply (reload the page data)
 */
export default function AskBox({ contextKind = 'GENERAL', contextId = null, locationId = null, examples = [], suggestions = [], title, onApplied, limit = 5 }) {
  const theme = useTheme();
  const classes = useStyles(theme);
  const { t, lang } = useT();
  // with no restaurant given, the question is about the company chosen in the picker (null = all)
  const { companyKey } = useJoya();
  const [items, setItems] = useState([]);
  const [text, setText] = useState('');
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const timer = useRef(null);
  const input = useRef(null);
  const ui = useJoyaStyles();
  // this chat's past questions for the field's ↑ / ↓ and grey completion (owner 2026-12-03); the examples feed the completion too
  const history = useQuestionHistory({ contextKind, contextId, items });
  const extra = useMemo(() => [...suggestions, ...examples], [suggestions, examples]);

  const load = () =>
    api(`/ai/requests${qs({ contextKind, contextId, limit })}`)
      .then((d) => setItems(d.requests))
      .catch(setErr);
  useEffect(() => {
    load();
    return () => clearTimeout(timer.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contextKind, contextId]);

  // poll while something is still being answered
  useEffect(() => {
    clearTimeout(timer.current);
    if (items.some((r) => r.status === 'THINKING')) timer.current = setTimeout(load, 3000);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items]);

  const send = async (q, { inChat = false } = {}) => {
    const question = (q ?? text).trim();
    if (!question) return;
    setBusy(true);
    setErr(null);
    try {
      const { request } = await api('/ai/ask', { method: 'POST', body: { question, contextKind, contextId, locationId, companyKey: locationId == null ? companyKey : null, lang, ...(inChat ? { inChat: true } : {}) } });
      setItems((xs) => [request, ...xs]);
      setText('');
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={classes.box}>
      <div className={classes.head}>{title || t('joya.ask.title')}</div>
      <div className={classes.form}>
        <div style={{ flex: 1 }}>
          <HistoryField fieldRef={input} fieldClassName={ui.input} rows={2} value={text} onChange={setText} history={history} extra={extra} onSubmit={() => send()} submitOn="ctrl-enter" placeholder={t('joya.ask.placeholder')} ariaLabel={title || t('joya.ask.title')} />
        </div>
        <Btn kind="primary" disabled={busy || !text.trim()} onClick={() => send()}>
          {t('joya.ask.send')}
        </Btn>
      </div>
      {examples.length && !text.trim() ? (
        <div className={classes.examples}>
          {examples.map((x) => (
            <button key={x} type="button" className={classes.chip} onClick={() => send(x)} disabled={busy}>
              {x}
            </button>
          ))}
        </div>
      ) : null}
      <div className={classes.meta} style={{ marginTop: '0.4rem' }}>
        {t('joya.ask.howItWorks')}
      </div>
      <ErrorBox error={err} />
      {items.map((r) => (
        <Answer
          key={r.id}
          r={r}
          onAskHere={() => send(r.question, { inChat: true })}
          onChanged={(what) => {
            load();
            if (what === 'apply') onApplied?.();
          }}
        />
      ))}
    </div>
  );
}
