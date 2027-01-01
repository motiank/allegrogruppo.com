// The chat of a main-menu area (pages/Area.js). Before the first question the ask field is in the
// middle of the page; after it, every question is a box (the question, a line, the answer; ↻ answers it again in the same box, ✎ puts it in the field to edit, × deletes)
// and the ask field stays fixed at the bottom of the screen. The field (HistoryField.js) scrolls this section's past
// questions with ↑ / ↓ and completes the typed text in grey from them (Tab takes it). Files dropped on the page
// (or picked with the paperclip) are read with the Allegro admin's upload code and imported on "Import" (FileDrop.js).
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createUseStyles, useTheme } from 'react-jss';
import { api, qs, ApiError } from './api.js';
import { useT, Term } from './i18n/index.js';
import { ErrorBox, fmtWhen } from './ui.js';
import { Answer, AttachedFile } from './AskBox.js';
import HistoryField, { useQuestionHistory } from './HistoryField.js';
import { useJoya } from './context.js';
import { useWindowDrop, DropOverlay, useUploads, UploadCard } from './FileDrop.js';
import { memoryStartId, groupThreads } from '../lib/chatMemory.js';

const CHAT_AREA = 8; // src/services/ai.js AREAS — the app's one chat (2026-12-05); an Excel / CSV statement is attached there

const useStyles = createUseStyles((theme) => ({
  // the full window width (owner 2026-11-28); the intro block stays centred in it
  start: { minHeight: 'calc(100vh - 190px)', display: 'flex', flexDirection: 'column', justifyContent: 'center', margin: '0 auto', width: '100%', minWidth: 0 },
  startTitle: { fontSize: '1.25rem', fontWeight: 650, textAlign: 'center', margin: '0 0 0.4rem' },
  intro: { fontSize: '0.84rem', color: theme.textSecondary, textAlign: 'center', margin: '0 0 1rem', lineHeight: 1.55 },
  note: { fontSize: '0.7rem', color: theme.textSecondary, textAlign: 'center', marginTop: '0.7rem', lineHeight: 1.5 },
  list: { margin: 0, paddingBottom: 110, minWidth: 0 },
  card: { position: 'relative', border: `1px solid ${theme.border}`, borderRadius: 12, background: theme.surface, padding: '0.7rem 0.85rem 0.8rem', marginBottom: '0.75rem' },
  // a thread (owner 2027-01-01: "reply to an answer like in WhatsApp — several rounds within one box; a clear distinction between the
  // user's request and the team's reply"): every round = the user's bubble (tinted, pushed to the end side) and the team's bubble
  round: { '& + &': { marginTop: '0.7rem', paddingTop: '0.7rem', borderTop: `1px dashed ${theme.border}` } },
  userRow: { display: 'flex', alignItems: 'flex-start', gap: '0.4rem', marginBottom: '0.5rem' },
  userBubble: { marginInlineStart: 'auto', maxWidth: '92%', minWidth: 0, background: `${theme.primary}22`, border: `1px solid ${theme.primary}66`, borderRadius: '14px 14px 4px 14px', padding: '0.5rem 0.75rem', '[dir=ltr] &': { borderRadius: '14px 14px 14px 4px' } },
  userText: { fontSize: '0.92rem', fontWeight: 600, lineHeight: 1.45, overflowWrap: 'anywhere' },
  teamBubble: { background: theme.background, border: `1px solid ${theme.border}`, borderRadius: '4px 14px 14px 14px', padding: '0.5rem 0.75rem 0.6rem', '[dir=ltr] &': { borderRadius: '14px 4px 14px 14px' } },
  bubbleHead: { display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.68rem', color: theme.textSecondary, marginBottom: '0.25rem' },
  who: { fontWeight: 650, color: theme.text },
  headSpacer: { flex: 1 },
  reply: { border: `1px solid ${theme.border}`, borderRadius: 999, padding: '0.1rem 0.55rem', background: 'none', color: theme.primary, fontFamily: 'inherit', fontSize: '0.7rem', fontWeight: 600, cursor: 'pointer', '&:hover': { borderColor: theme.primary } },
  quote: { fontSize: '0.74rem', color: theme.textSecondary, borderInlineStart: `3px solid ${theme.primary}99`, paddingInlineStart: '0.5rem', margin: '0 0 0.35rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  // the bar above the field while a reply is being written
  replyBar: { display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.78rem', padding: '0.3rem 0.6rem', margin: '0 0 0.4rem', borderRadius: 10, background: theme.surface, borderInlineStart: `3px solid ${theme.primary}`, color: theme.text, '& b': { fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0, flex: 1 }, '& button': { border: 0, background: 'none', cursor: 'pointer', color: theme.textSecondary, padding: 0, lineHeight: 1, flex: 'none' } },
  cardHead: { display: 'flex', alignItems: 'flex-start', gap: '0.5rem' },
  cardTitle: { flex: 1, minWidth: 0, fontSize: '0.92rem', fontWeight: 650, lineHeight: 1.45, overflowWrap: 'anywhere' },
  when: { fontSize: '0.68rem', color: theme.textSecondary, marginTop: '0.1rem' },
  x: {
    flex: 'none',
    width: 26,
    height: 26,
    borderRadius: 999,
    border: 0,
    background: 'none',
    color: theme.textSecondary,
    fontSize: '1.05rem',
    lineHeight: 1,
    cursor: 'pointer',
    '&:hover': { background: 'rgba(127,127,127,0.16)', color: theme.text },
  },
  // the box's buttons: send again, edit, delete
  tools: { flex: 'none', display: 'flex', alignItems: 'center', gap: '0.15rem' },
  tool: {
    width: 26,
    height: 26,
    borderRadius: 999,
    border: 0,
    background: 'none',
    color: theme.textSecondary,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
    '&:hover': { background: 'rgba(127,127,127,0.16)', color: theme.text },
    '&:disabled': { opacity: 0.4, cursor: 'default' },
  },
  older: { textAlign: 'center', fontSize: '0.75rem', color: theme.textSecondary, padding: '0.3rem 0 0.7rem' },
  // where the AI's memory starts (owner 2026-12-31): a thin line with a short note above the oldest question it still remembers
  memory: { display: 'flex', alignItems: 'center', gap: '0.6rem', fontSize: '0.7rem', color: theme.textSecondary, margin: '0.2rem 0 0.6rem', '&::before, &::after': { content: '""', flex: 1, borderTop: `1px dashed ${theme.border}` } },
  // the runner's state (owner 2026-12-31): a banner when the AI is down or its login died
  banner: { border: '1px solid #d29922', borderRadius: 10, padding: '0.5rem 0.75rem', margin: '0 0 0.6rem', fontSize: '0.8rem', lineHeight: 1.5, background: 'rgba(210,153,34,0.08)' },
  // a deleted question can be taken back for a few seconds (owner 2026-12-31: the × next to ↻ had no confirmation)
  undo: { display: 'flex', alignItems: 'center', gap: '0.6rem', fontSize: '0.8rem', padding: '0.35rem 0.7rem', margin: '0 0 0.4rem', borderRadius: 999, background: theme.surface2 || theme.surface, border: `1px solid ${theme.border}`, '& button': { border: 0, background: 'none', color: theme.primary, cursor: 'pointer', fontFamily: 'inherit', fontWeight: 600, fontSize: '0.8rem' } },
  sep: { border: 0, borderTop: `1px solid ${theme.border}`, margin: '0.55rem 0 0.3rem' },
  dock: {
    position: 'fixed',
    insetInline: 0,
    bottom: 0,
    zIndex: 15,
    background: theme.background,
    borderTop: `1px solid ${theme.border}`,
    padding: '0.55rem 1rem calc(0.55rem + env(safe-area-inset-bottom))',
  },
  dockInner: { margin: 0 },
  // the field and the send button
  composer: { position: 'relative' },
  row: { display: 'flex', alignItems: 'flex-end', gap: '0.45rem' },
  field: {
    display: 'block',
    width: '100%',
    minWidth: 0,
    resize: 'none',
    border: `1px solid ${theme.border}`,
    borderRadius: 22,
    padding: '0.6rem 1rem',
    background: theme.surface,
    color: theme.text,
    fontSize: '0.95rem',
    lineHeight: 1.4,
    fontFamily: 'inherit',
    maxHeight: 140,
    overflowY: 'hidden',
    outline: 'none',
    '&:focus': { borderColor: theme.primary },
  },
  send: {
    flex: 'none',
    width: 44,
    height: 44,
    borderRadius: 999,
    border: 0,
    background: theme.primary,
    color: '#fff',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
    '&:hover': { background: theme.primaryHover },
    '&:disabled': { opacity: 0.45, cursor: 'default' },
  },
  chip: { display: 'inline-flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.8rem', padding: '0.2rem 0.55rem', margin: '0 0 0.35rem', borderRadius: 999, background: theme.surface2 || theme.surface, border: `1px solid ${theme.border}`, maxWidth: '100%', '& b': { fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, '& button': { border: 0, background: 'none', cursor: 'pointer', color: theme.textSecondary, padding: 0, lineHeight: 1 } },
  // the bar above the field while the chat works on a legal document with the writer (owner 2026-12-05)
  docBar: { display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.78rem', padding: '0.25rem 0.6rem', margin: '0 0 0.4rem', borderRadius: 999, background: theme.surface2 || theme.surface, border: `1px solid ${theme.primary}`, color: theme.text, maxWidth: '100%', '& b': { fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }, '& a': { color: theme.primary }, '& button': { border: 0, background: 'none', cursor: 'pointer', color: theme.primary, padding: 0, fontFamily: 'inherit', fontSize: '0.78rem', fontWeight: 600, flex: 'none' } },
  attach: {
    flex: 'none',
    width: 44,
    height: 44,
    borderRadius: 999,
    border: `1px solid ${theme.border}`,
    background: theme.surface,
    color: theme.textSecondary,
    fontSize: '1.15rem',
    cursor: 'pointer',
    '&:hover': { color: theme.text },
  },
}));

/** The arrow of the send button. It points to where the text runs: left in Hebrew, right in English. */
function SendIcon({ rtl }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" style={rtl ? { transform: 'scaleX(-1)' } : null}>
      <path fill="currentColor" d="M3.4 20.4 21 12 3.4 3.6 3.4 10.1 15 12 3.4 13.9z" />
    </svg>
  );
}

const RefreshIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true">
    <path fill="currentColor" d="M17.65 6.35A7.96 7.96 0 0 0 12 4a8 8 0 1 0 7.73 10h-2.08A6 6 0 1 1 12 6c1.66 0 3.14.69 4.22 1.78L13 11h7V4z" />
  </svg>
);
const EditIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true">
    <path fill="currentColor" d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75zM20.71 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75z" />
  </svg>
);

// draft: { text, n } — "edit" on a question box puts its text in the field (n changes on every click).
// The field is HistoryField: ↑ / ↓ scroll this section's past questions, a grey completion while typing, Tab takes it
// (owner 2026-12-03 — the dropdown of suggestions is gone; the section's fixed questions only feed the completion).
function Composer({ classes, history, suggestions, busy, onSend, onFiles, draft, attached = null, onRemoveAttached = null, docMode = null, onStopDoc = null, pinned = null, onUnpin = null, replyTo = null, onCancelReply = null }) {
  const { t, isRtl } = useT();
  const [text, setText] = useState('');
  const field = useRef(null);
  const picker = useRef(null);
  const typed = text.trim();

  useEffect(() => {
    if (!draft) return;
    setText(draft.text);
    const el = field.current;
    if (!el) return;
    el.focus();
    requestAnimationFrame(() => el.setSelectionRange(draft.text.length, draft.text.length));
  }, [draft]);

  // with a file attached the question may be empty (the chat sends the default question for it)
  const canSend = (typed || attached) && !busy;
  const send = async () => {
    if (!canSend) return;
    if (await onSend(typed)) setText('');
  };

  return (
    <div className={classes.composer}>
      {docMode ? (
        <div className={classes.docBar} dir="auto">
          <span>✍️ {t('joya.ask.doc.bar')}</span>
          <b title={docMode.title}>{docMode.title}</b>
          <button type="button" onClick={onStopDoc}>{t('joya.ask.doc.stop')}</button>
        </div>
      ) : null}
      {replyTo ? (
        <div className={classes.replyBar} dir="auto">
          <span>↩ {t('joya.ask.replyingTo')}</span>
          <b title={replyTo.question}>{replyTo.question}</b>
          <button type="button" onClick={onCancelReply} aria-label={t('joya.ask.replyCancel')} title={t('joya.ask.replyCancel')}>
            ✕
          </button>
        </div>
      ) : null}
      {attached ? (
        <div className={classes.chip} dir="auto">
          📎 <b title={attached.name}>{attached.name}</b>
          <button type="button" onClick={onRemoveAttached} aria-label={t('joya.ask.attachRemove')} title={t('joya.ask.attachRemove')}>
            ✕
          </button>
        </div>
      ) : pinned ? (
        <div className={classes.chip} dir="auto" title={t('joya.ask.pinned')}>
          📌 <b title={pinned.name}>{pinned.name}</b>
          <span>{t('joya.ask.pinnedNote')}</span>
          <button type="button" onClick={onUnpin} aria-label={t('joya.ask.unpin')} title={t('joya.ask.unpin')}>
            ✕
          </button>
        </div>
      ) : null}
      <div className={classes.row}>
        {onFiles ? (
          <>
            <button type="button" className={classes.attach} onClick={() => picker.current?.click()} aria-label={t('joya.files.attach')} title={t('joya.files.attach')}>
              📎
            </button>
            <input
              ref={picker}
              type="file"
              multiple
              hidden
              onChange={(e) => {
                const files = [...(e.target.files || [])];
                e.target.value = '';
                if (files.length) onFiles(files);
              }}
            />
          </>
        ) : null}
        <HistoryField
          fieldRef={field}
          fieldClassName={classes.field}
          value={text}
          onChange={setText}
          history={history}
          extra={suggestions}
          onSubmit={send}
          submitOn="enter"
          autoGrow
          placeholder={attached ? t('joya.ask.attachPlaceholder') : replyTo ? t('joya.ask.replyPlaceholder') : t('joya.area.placeholder')}
          ariaLabel={t('joya.area.askTitle')}
        />
        <button type="button" className={classes.send} disabled={!canSend} onClick={send} aria-label={t('joya.ask.send')} title={t('joya.ask.send')}>
          <SendIcon rtl={isRtl} />
        </button>
      </div>
    </div>
  );
}

/**
 * One thread: the first question and every reply to its answers, oldest first — each round a user bubble (the question, with the
 * ↻ ✎ × tools) and a team bubble (the answer, with ↩ reply). rows = the thread's requests, ascending by id.
 */
function Thread({ rows, classes, busy, onDelete, onChanged, onResend, onEdit, onAskHere, onWorkOn, workingOn, onSend, onReply, memoryStart = null, memory = null }) {
  const { t } = useT();
  return (
    <div className={classes.card}>
      {rows.map((r, i) => (
        <div key={r.id} className={classes.round}>
          {memoryStart === r.id ? (
            <div className={classes.memory} dir="auto" title={t('joya.ask.memory.title')}>
              <span>🧠 {t('joya.ask.memory.start', { n: memory?.max ?? 8, h: memory?.hours ?? 12 })}</span>
            </div>
          ) : null}
          <div className={classes.userRow}>
            <div className={classes.tools}>
              <button type="button" className={classes.tool} onClick={() => onResend(r)} disabled={busy || r.status === 'THINKING'} aria-label={t('joya.ask.resend')} title={t('joya.ask.resend')}>
                <RefreshIcon />
              </button>
              <button type="button" className={classes.tool} onClick={() => onEdit(r)} aria-label={t('joya.ask.edit')} title={t('joya.ask.edit')}>
                <EditIcon />
              </button>
              <button type="button" className={classes.x} onClick={() => onDelete(r)} aria-label={t('joya.ask.delete')} title={t('joya.ask.delete')}>
                ×
              </button>
            </div>
            <div className={classes.userBubble} dir="auto">
              <div className={classes.bubbleHead}>
                <span className={classes.who}>👤 {t('joya.ask.you')}</span>
                <Term>{fmtWhen(r.createdAt)}</Term>
              </div>
              {r.meta?.replyTo && (i === 0 || rows[i - 1].id !== r.meta.replyTo.id) ? (
                <div className={classes.quote} title={r.meta.replyTo.question}>
                  ↩ {t('joya.ask.inReplyTo')} {r.meta.replyTo.question}
                </div>
              ) : null}
              <div className={classes.userText}>{r.question}</div>
              <AttachedFile a={r.meta?.attachment} />
            </div>
          </div>
          <div className={classes.teamBubble}>
            <div className={classes.bubbleHead}>
              <span className={classes.who}>🏢 {t('joya.ask.hq')}</span>
              {r.meta?.team?.badge ? <span>· {r.meta.team.badge}</span> : null}
              <span className={classes.headSpacer} />
              {r.status === 'ANSWERED' && onReply ? (
                <button type="button" className={classes.reply} onClick={() => onReply(r)} title={t('joya.ask.replyTitle')}>
                  ↩ {t('joya.ask.reply')}
                </button>
              ) : null}
            </div>
            <Answer r={r} head={false} onChanged={onChanged} onAskHere={() => onAskHere(r)} onWorkOn={onWorkOn} workingOn={workingOn} onRetry={() => onResend(r)} onSend={onSend} />
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * @param {object} p
 * @param {number} p.contextId     the area (src/services/ai.js AREAS)
 * @param {string} [p.locationId]
 * @param {string} p.title          shown above the field before the first question
 * @param {string} [p.intro]
 * @param {string[]} p.suggestions  the area's questions (translated)
 */
// a chat shows its newest PAGE questions; scrolling to the top loads the PAGE before, up to KEEP (the server keeps
// only the newest KEEP of a chat, ai.js CHAT_KEEP)
const PAGE = 10;
const KEEP = 100;

export default function ChatArea({ contextId, locationId = null, title, intro, suggestions = [], onChanged = null }) {
  const theme = useTheme();
  const classes = useStyles(theme);
  const { t, lang } = useT();
  // with no restaurant given, the question is about the company chosen in the picker (null = all)
  const { companyKey } = useJoya();
  const [items, setItems] = useState(null); // newest first, as the server sends them
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState(null);
  const timer = useRef(null);
  const scrollDown = useRef(false);
  const [hasMore, setHasMore] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  // distance from the page bottom before older questions are added on top, so the view does not jump
  const keepPos = useRef(null);
  const olderAdded = useRef(false);
  // true after the first scroll to the bottom; before it, the top of the list is in view and must not load more
  const [ready, setReady] = useState(false);
  const top = useRef(null);
  const contextKind = 'AREA';
  const { uploads, add: addFiles, run: importFiles, remove: removeUpload } = useUploads();
  // Every file (dropped or picked with 📎) goes first through the admin's Upload files code (owner 2026-11-14: "the
  // upload button = the same code as the admin's upload page"): a file the recognizer knows (bank statement, bank
  // transaction status, Tabit report…) gets an import card. Only a file it does NOT know can be a file for the QUESTION
  // (a supplier's / customer's statement to compare with the books, owner 2026-11-10): a PDF anywhere, or an Excel / CSV
  // in the accounting chat, is attached to the next question (POST /ai/ask-file).
  const [attached, setAttached] = useState(null);
  // the pinned file (owner 2026-12-31, after "the file did not reach me in this request"): after a question with a file, the file stays
  // pinned to the chat — every next question carries it (the server copies its text from that request) until the user unpins it
  const pinKey = `joya.pinned.${contextId}`;
  const [pinned, setPinnedState] = useState(() => {
    try {
      return JSON.parse(sessionStorage.getItem(pinKey) || 'null');
    } catch {
      return null;
    }
  });
  const setPinned = (p) => {
    setPinnedState(p);
    try {
      if (p) sessionStorage.setItem(pinKey, JSON.stringify(p));
      else sessionStorage.removeItem(pinKey);
    } catch {
      /* no storage */
    }
  };
  // the answer the next question replies to (owner 2027-01-01): { id, question }; the bar above the field shows it
  const [replyTo, setReplyTo] = useState(null);
  // a deleted question waits UNDO_MS before the server is told (owner 2026-12-31)
  const [undo, setUndo] = useState(null);
  const undoTimer = useRef(null);
  // the AI runner's state and the memory window (GET /ai/status): a banner when the AI is down or its login died
  const [status, setStatus] = useState(null);
  const loadStatus = () => api('/ai/status').then(setStatus).catch(() => {});
  useEffect(() => {
    loadStatus();
    const id = setInterval(loadStatus, 120_000);
    return () => clearInterval(id);
  }, []);
  // the chat works on a legal document with the writer (owner 2026-12-05: "switch to work directly with the writer"): every question
  // goes to the writer with that document, until "finish"; kept across a reload per chat
  const docKey = `joya.docMode.${contextId}`;
  const [docMode, setDocModeState] = useState(() => {
    try {
      return JSON.parse(sessionStorage.getItem(docKey) || 'null');
    } catch {
      return null;
    }
  });
  const setDocMode = (d) => {
    setDocModeState(d);
    try {
      if (d) sessionStorage.setItem(docKey, JSON.stringify(d));
      else sessionStorage.removeItem(docKey);
    } catch {
      /* no storage */
    }
  };
  const forQuestion = (f) => /\.pdf$/i.test(f.name) || f.type === 'application/pdf' || (contextId === CHAT_AREA && /\.(xlsx|csv)$/i.test(f.name));
  const takeFiles = async (files) => {
    const q = await addFiles(files, { forQuestion });
    if (q) setAttached(q);
  };
  const dragging = useWindowDrop((files) => {
    scrollDown.current = true;
    takeFiles(files);
  });

  // the newest page; the older questions already loaded stay (a refresh while one is being answered)
  const load = () =>
    api(`/ai/requests${qs({ contextKind, contextId, limit: PAGE })}`)
      .then((d) => {
        const fresh = d.requests;
        setItems((xs) => {
          if (xs == null) {
            setHasMore(fresh.length === PAGE);
            return fresh;
          }
          const ids = new Set(fresh.map((r) => r.id));
          const low = fresh.length ? fresh[fresh.length - 1].id : Infinity;
          return [...fresh, ...xs.filter((r) => !ids.has(r.id) && r.id < low)];
        });
      })
      .catch(setErr);
  const loadOlder = async () => {
    if (!hasMore || loadingOlder || !items?.length) return;
    setLoadingOlder(true);
    try {
      const d = await api(`/ai/requests${qs({ contextKind, contextId, limit: PAGE, beforeId: items[items.length - 1].id })}`);
      keepPos.current = document.documentElement.scrollHeight - window.scrollY;
      olderAdded.current = d.requests.length > 0;
      setItems((xs) => {
        const next = [...xs, ...d.requests.filter((r) => !xs.some((x) => x.id === r.id))];
        setHasMore(d.requests.length === PAGE && next.length < KEEP);
        return next;
      });
    } catch (e) {
      setErr(e);
    } finally {
      setLoadingOlder(false);
    }
  };
  useEffect(() => {
    load();
    return () => clearTimeout(timer.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contextId]);

  // poll while something is still being answered
  useEffect(() => {
    clearTimeout(timer.current);
    if (items?.some((r) => r.status === 'THINKING')) timer.current = setTimeout(load, 3000);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items]);

  useLayoutEffect(() => {
    if (keepPos.current == null) return;
    window.scrollTo({ top: document.documentElement.scrollHeight - keepPos.current, behavior: 'auto' });
    keepPos.current = null;
  }, [items]);
  // the newest question is at the bottom, next to the field
  useEffect(() => {
    if (!items?.length) return;
    // older questions were added on top: the view stays where it was (above)
    if (olderAdded.current) {
      olderAdded.current = false;
      return;
    }
    const smooth = scrollDown.current;
    scrollDown.current = false;
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
    requestAnimationFrame(() => setReady(true));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items?.length, items?.[0]?.status, uploads.length]);

  // scrolled to the top of the list → the page of older questions
  useEffect(() => {
    const el = top.current;
    if (!el || !hasMore || !ready) return;
    const io = new IntersectionObserver((es) => es[0].isIntersecting && loadOlder(), { rootMargin: '200px 0px 0px 0px' });
    io.observe(el);
    return () => io.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasMore, items, loadingOlder, ready]);

  // this section's past questions (newest first) for the field's ↑ / ↓ and grey completion
  const history = useQuestionHistory({ contextKind, contextId, items });

  // inChat: the user chose "show it here" under a two-links answer (AskBox PageChoice) — the server answers the normal way
  const send = async (question, { inChat = false } = {}) => {
    setBusy(true);
    setErr(null);
    try {
      let request;
      if (attached && !inChat) {
        const form = new FormData();
        form.append('file', attached, attached.name);
        form.append('question', question || t('joya.ask.attachDefault'));
        form.append('contextKind', contextKind);
        form.append('contextId', String(contextId));
        if (locationId) form.append('locationId', locationId);
        else if (companyKey) form.append('companyKey', companyKey);
        form.append('lang', lang);
        if (replyTo?.id) form.append('replyTo', String(replyTo.id));
        const res = await fetch('/api/joya/ai/ask-file', { method: 'POST', body: form, credentials: 'same-origin' });
        const data = await res.json().catch(() => null);
        if (!res.ok) throw new ApiError(res.status, data);
        request = data.request;
        setAttached(null);
        if (request?.meta?.attachment?.name) setPinned({ requestId: request.id, name: request.meta.attachment.name });
      } else {
        ({ request } = await api('/ai/ask', { method: 'POST', body: { question, contextKind, contextId, locationId, companyKey: locationId == null ? companyKey : null, lang, ...(inChat ? { inChat: true } : {}), ...(pinned?.requestId && !inChat ? { attachmentFrom: pinned.requestId } : {}), ...(replyTo?.id && !inChat ? { replyTo: replyTo.id } : {}), ...(docMode?.requestId && !inChat ? { document: { requestId: docMode.requestId } } : {}) } }));
      }
      scrollDown.current = true;
      setItems((xs) => [request, ...(xs || [])]);
      setReplyTo(null);
      return true;
    } catch (e) {
      setErr(e);
      if (e?.status >= 500 || e?.status === 0) loadStatus();
      return false;
    } finally {
      setBusy(false);
    }
  };
  // ↻ / "send again": the same question is asked again as a NEW question at the bottom (the old answer stays, owner 2026-12-31)
  const retry = async (id) => {
    setErr(null);
    try {
      const { request } = await api(`/ai/requests/${id}/retry`, { method: 'POST' });
      scrollDown.current = true;
      setItems((xs) => [request, ...xs.filter((r) => r.id !== request.id)]);
    } catch (e) {
      setErr(e);
    }
  };
  // ×: the question leaves the screen at once and can be taken back for UNDO_MS; then the server deletes it
  const UNDO_MS = 6000;
  const deleteNow = async (r) => {
    try {
      await api(`/ai/requests/${r.id}`, { method: 'DELETE' });
    } catch (e) {
      setItems((xs) => (xs.some((x) => x.id === r.id) ? xs : [...xs, r].sort((a, b) => b.id - a.id)));
      setErr(e);
    }
  };
  const remove = (id) => {
    const r = items.find((x) => x.id === id);
    if (!r) return;
    if (undo) {
      clearTimeout(undoTimer.current);
      deleteNow(undo.r);
    }
    setItems((xs) => xs.filter((x) => x.id !== id));
    setUndo({ r });
    undoTimer.current = setTimeout(() => {
      setUndo(null);
      deleteNow(r);
    }, UNDO_MS);
  };
  const takeBack = () => {
    if (!undo) return;
    clearTimeout(undoTimer.current);
    setItems((xs) => [...xs, undo.r].sort((a, b) => b.id - a.id));
    setUndo(null);
  };
  useEffect(() => () => {
    // leaving the chat with a deletion pending: it happens now
    if (undoTimer.current) clearTimeout(undoTimer.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const memoryStart = useMemo(() => (items ? memoryStartId(items, status?.memory || { max: 8, hours: 12 }) : null), [items, status]);
  // the threads (owner 2027-01-01): a question and the replies to its answers share one box (meta.threadRoot), rounds ascending;
  // the boxes are ordered by their newest round, so the thread just replied to sits at the bottom, next to the field
  const threads = useMemo(() => groupThreads(items), [items]);
  const banner = status && status.state !== 'ok' ? (
    <div className={classes.banner} dir="auto" role="status">
      ⚠ {t(`joya.ask.runner.${status.state}`, { reason: status.reason || '' })}
    </div>
  ) : null;
  const undoBar = undo ? (
    <div className={classes.undo} dir="auto" role="status">
      <span>{t('joya.ask.undo.deleted')}</span>
      <button type="button" onClick={takeBack}>{t('joya.ask.undo.button')}</button>
    </div>
  ) : null;

  if (items == null) return <ErrorBox error={err} />;
  const composer = <Composer classes={classes} history={history} suggestions={suggestions} busy={busy} onSend={send} onFiles={takeFiles} draft={draft} attached={attached} onRemoveAttached={() => setAttached(null)} docMode={docMode} onStopDoc={() => setDocMode(null)} pinned={pinned} onUnpin={() => setPinned(null)} replyTo={replyTo} onCancelReply={() => setReplyTo(null)} />;
  const overlay = dragging ? <DropOverlay /> : null;

  if (!items.length && !uploads.length)
    return (
      <div className={classes.start}>
        {overlay}
        <h2 className={classes.startTitle}>{title}</h2>
        {intro ? <p className={classes.intro}>{intro}</p> : null}
        {banner}
        {undoBar}
        {composer}
        <ErrorBox error={err} />
        <div className={classes.note}>{t('joya.ask.howItWorks')}</div>
      </div>
    );

  return (
    <>
      {overlay}
      <div className={classes.list}>
        <div ref={top} className={classes.older}>
          {loadingOlder ? t('joya.ask.loadingOlder') : hasMore ? '' : items.length >= KEEP ? t('joya.ask.keepNote', { n: KEEP }) : ''}
        </div>
        {banner}
        {threads.map((rows) => (
          <Thread
            key={rows[0].id}
            rows={rows}
            classes={classes}
            busy={busy}
            memoryStart={memoryStart}
            memory={status?.memory || null}
            onSend={(text) => send(text)}
            onReply={(r) => {
              setReplyTo({ id: r.id, question: r.question });
              setDraft((d) => ({ text: '', n: (d?.n || 0) + 1 }));
            }}
            onDelete={(r) => remove(r.id)}
            onChanged={(what) => {
              load();
              if (what === 'apply') onChanged?.();
            }}
            onResend={(r) => retry(r.id)}
            onAskHere={(r) => send(r.question, { inChat: true })}
            onEdit={(r) => setDraft((d) => ({ text: r.question, n: (d?.n || 0) + 1 }))}
            onWorkOn={(d) => setDocMode(d)}
            workingOn={docMode?.docId || null}
          />
        ))}
        {uploads.map((u) => (
          <UploadCard key={u.key} u={u} onImport={(rests) => importFiles(u, rests)} onRemove={() => removeUpload(u.key)} />
        ))}
        <ErrorBox error={err} />
      </div>
      <div className={classes.dock}>
        <div className={classes.dockInner}>
          {undoBar}
          {composer}
        </div>
      </div>
    </>
  );
}
