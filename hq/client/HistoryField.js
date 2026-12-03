// The chat's text field with the arrow-key history and the grey completion (owner 2026-12-03: "remove the suggestions
// and the history list under the text field; a grey suggestion instead — ↑ / ↓ scroll the past prompts, typing searches
// the history and shows the match as grey text, Tab turns it into the real prompt; separated by section: accounting,
// manpower…"). Used by the area chats (ChatArea.js Composer) and the other chat boxes (AskBox.js). The history is the
// user's own past questions of THIS chat (section), newest first: the server's list (GET /api/joya/ai/history) merged
// with the questions shown on the page. The rules are pure (lib/promptHistory.js).
//
//   ↑ (caret on the first line)  the question before; ↓ (caret on the last line) the next one, back to the draft at the end
//   typing                       a past question that starts with the text is drawn in grey after it; one that only holds
//                                the typed words is shown as a "Tab:" hint line under the field
//   Tab                          puts the grey suggestion in the field; Esc hides it for this text
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createUseStyles } from 'react-jss';
import { api, qs } from './api.js';
import { useT } from './i18n/index.js';
import { mergeHistory, completionOf, stepHistory, caretOnFirstLine, caretOnLastLine } from '../lib/promptHistory.js';

/** The user's past questions of one chat (section), newest first, with the page's own items first. */
export function useQuestionHistory({ contextKind, contextId, items }) {
  const [server, setServer] = useState([]);
  useEffect(() => {
    let on = true;
    setServer([]);
    api(`/ai/history${qs({ contextKind, contextId })}`)
      .then((d) => on && setServer(d.questions || []))
      .catch(() => {});
    return () => {
      on = false;
    };
  }, [contextKind, contextId]);
  return useMemo(() => mergeHistory((items || []).map((r) => r.question), server), [items, server]);
}

const useStyles = createUseStyles((theme) => ({
  wrap: { flex: 1, minWidth: 0, position: 'relative' },
  box: { position: 'relative', minWidth: 0 },
  // the mirror lies OVER the field with the same box and font: the typed text transparent (the field's own shows through),
  // the completion grey — so the grey text sits exactly where typing would continue
  mirror: { position: 'absolute', inset: 0, zIndex: 1, pointerEvents: 'none', color: 'transparent', background: 'transparent', borderColor: 'transparent', overflow: 'hidden', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', height: 'auto', minHeight: '100%', boxShadow: 'none' },
  ghost: { color: theme.textSecondary, opacity: 0.75 },
  // the "Tab:" line floats ABOVE the field (it never moves the field or the buttons), in the page's own direction
  hint: { position: 'absolute', bottom: 'calc(100% + 4px)', insetInline: 0, zIndex: 2, fontSize: '0.78rem', color: theme.textSecondary, background: theme.surface, border: `1px solid ${theme.border}`, borderRadius: 10, padding: '0.25rem 0.7rem', cursor: 'pointer', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'start', '& kbd': { font: 'inherit', fontSize: '0.7rem', border: `1px solid ${theme.border}`, borderRadius: 4, padding: '0 4px', marginInlineEnd: 4 } },
}));

/**
 * @param {object} p
 * @param {string} p.value
 * @param {(text: string) => void} p.onChange
 * @param {string[]} p.history   the past questions of this chat, newest first (useQuestionHistory)
 * @param {string[]} [p.extra]   the section's fixed questions — searched after the history, never in the ↑ / ↓ history
 * @param {() => void} p.onSubmit
 * @param {'enter' | 'ctrl-enter'} [p.submitOn]  Enter sends (the area chat) or only Ctrl/Cmd + Enter (the other boxes)
 * @param {string} p.fieldClassName   the textarea's class (also the mirror's, so both have the same box)
 * @param {boolean} [p.autoGrow]      the field grows with the text and the grey completion, up to maxHeight
 */
export default function HistoryField({ value, onChange, history = [], extra = [], onSubmit, submitOn = 'enter', fieldClassName, fieldRef = null, autoGrow = false, maxHeight = 140, rows = 1, placeholder, ariaLabel, disabled = false }) {
  const c = useStyles();
  const { t } = useT();
  const own = useRef(null);
  const field = fieldRef || own;
  const mirror = useRef(null);
  const [index, setIndex] = useState(-1); // -1 = the user's own draft
  const [draft, setDraft] = useState('');
  const [dismissed, setDismissed] = useState(null);
  const completion = useMemo(() => (dismissed === value ? null : completionOf(value, history, extra)), [value, history, extra, dismissed]);
  const ghost = completion?.kind === 'prefix' ? completion.rest : '';

  const caretToEnd = () => {
    const el = field.current;
    if (!el) return;
    requestAnimationFrame(() => {
      const n = el.value.length;
      el.setSelectionRange(n, n);
    });
  };
  const set = (text, { browsing = false } = {}) => {
    onChange(text);
    if (!browsing) setIndex(-1);
    caretToEnd();
  };
  const accept = () => {
    if (!completion) return;
    set(completion.full);
  };

  useLayoutEffect(() => {
    if (!autoGrow) return;
    const el = field.current;
    if (!el) return;
    el.style.height = 'auto';
    const h = Math.max(el.scrollHeight, mirror.current?.scrollHeight || 0) + 2;
    el.style.height = `${h}px`;
    el.style.overflowY = h > maxHeight ? 'auto' : 'hidden';
  }, [value, ghost, autoGrow, maxHeight, field]);

  const onKeyDown = (e) => {
    const el = e.currentTarget;
    if (e.key === 'Tab' && !e.shiftKey && completion) {
      e.preventDefault();
      accept();
    } else if (e.key === 'ArrowUp' && !e.shiftKey && !e.altKey && history.length && (value === '' || caretOnFirstLine(value, el.selectionStart))) {
      const next = stepHistory(history, index, 1);
      if (next === index) return;
      e.preventDefault();
      if (index === -1) setDraft(value);
      setIndex(next);
      set(history[next], { browsing: true });
    } else if (e.key === 'ArrowDown' && !e.shiftKey && !e.altKey && index >= 0 && caretOnLastLine(value, el.selectionStart)) {
      e.preventDefault();
      const next = stepHistory(history, index, -1);
      setIndex(next);
      set(next === -1 ? draft : history[next], { browsing: true });
    } else if (e.key === 'Escape' && completion) {
      e.preventDefault();
      setDismissed(value);
    } else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      if (submitOn === 'enter' ? !e.shiftKey : e.ctrlKey || e.metaKey) {
        e.preventDefault();
        onSubmit?.();
      }
    }
  };

  return (
    <div className={c.wrap}>
      <div className={c.box}>
        <textarea
          ref={field}
          className={fieldClassName}
          rows={rows}
          dir="auto"
          value={value}
          placeholder={placeholder}
          aria-label={ariaLabel}
          aria-autocomplete="inline"
          title={t('joya.ask.historyHint')}
          disabled={disabled}
          onChange={(e) => {
            onChange(e.target.value);
            setIndex(-1);
          }}
          onScroll={(e) => {
            if (mirror.current) mirror.current.scrollTop = e.currentTarget.scrollTop;
          }}
          onKeyDown={onKeyDown}
        />
        {ghost ? (
          <div ref={mirror} className={`${fieldClassName} ${c.mirror}`} dir="auto" aria-hidden="true">
            {value}
            <span className={c.ghost}>{ghost}</span>
          </div>
        ) : null}
      </div>
      {completion?.kind === 'match' ? (
        <div
          className={c.hint}
          role="button"
          tabIndex={-1}
          title={completion.full}
          // mousedown, not click: a click would first blur the field
          onMouseDown={(e) => {
            e.preventDefault();
            accept();
          }}
        >
          <kbd>Tab</kbd>
          {completion.full}
        </div>
      ) : null}
    </div>
  );
}
