// The small icons on top of a table in Joya (owner 2026-12-02): copy (the HTML with the style embedded, for an email),
// Excel (a download), Google Sheet (made in Drive on click, opened in a new tab). The work is shared/tableTools.js — the
// same code the bank reconciliation report inlines; this is only the React bar. Place it right before the table and
// give it the table's ref:  <TableTools forRef={tableRef} title="…" />. In the chat, `xlsxHref` points the Excel icon at
// the answer's own file (richer than the shown cells).
import React, { useMemo, useRef, useState } from 'react';
import { createUseStyles } from 'react-jss';
import { tableTools } from '../../shared/tableTools.js';
import { useT } from './i18n/index.js';

export const TABLE_API = '/api/joya/tables';
let shared = null;
/** The one tableTools instance of the page. */
export function tools() {
  if (!shared) shared = tableTools();
  return shared;
}

const useStyles = createUseStyles({
  bar: { display: 'flex', gap: 2, alignItems: 'center', margin: '6px 0 2px', font: '12px Arial, sans-serif', color: '#666', '@media print': { display: 'none' } },
  btn: {
    all: 'unset', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 22, height: 22, borderRadius: 4, color: '#8a8a8a', lineHeight: 0,
    '&:hover': { background: 'rgba(127,127,127,.18)', color: 'inherit' },
    '&:focus-visible': { outline: '2px solid #4a90d9' },
    '&:disabled': { cursor: 'default', opacity: 0.5 },
  },
  msg: { margin: '0 6px', fontSize: 11, color: '#2a7' },
  bad: { color: '#c00' },
});

/** The icons above ONE table given as the only child: the child gets the ref. <TableWithTools title="…"><table>…</table></TableWithTools> */
export function TableWithTools({ title, xlsxHref = null, children }) {
  const ref = useRef(null);
  const child = React.Children.only(children);
  return (
    <>
      <TableTools forRef={ref} title={title} xlsxHref={xlsxHref} />
      {React.cloneElement(child, { ref })}
    </>
  );
}

/**
 * @param {{ forRef: React.RefObject<HTMLTableElement>, title?: string, xlsxHref?: string, api?: string, className?: string }} p
 */
export function TableTools({ forRef, title, xlsxHref = null, api = TABLE_API, className }) {
  const c = useStyles();
  const { t } = useT();
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(null);
  const T = tools();
  const labels = useMemo(() => ({ copy: t('joya.table.copy'), xlsx: t('joya.table.excel'), sheet: t('joya.table.sheet'), copied: t('joya.table.copied'), making: t('joya.table.making'), failed: t('joya.table.failed') }), [t]);
  const say = (text, bad = false) => {
    setMsg(text ? { text, bad } : null);
    if (text) setTimeout(() => setMsg((m) => (m && m.text === text ? null : m)), 2500);
  };
  const run = (kind, fn) => async () => {
    const table = forRef?.current;
    if (!table) return;
    setBusy(kind);
    say(kind === 'copy' ? null : labels.making);
    try {
      await fn(table);
      say(kind === 'copy' ? labels.copied : null);
    } catch (e) {
      say(`${labels.failed}: ${e?.message || e}`, true);
    } finally {
      setBusy(null);
    }
  };
  const opts = { api, title, labels };
  const icon = (kind) => <span dangerouslySetInnerHTML={{ __html: T.ICON[kind] }} />;
  return (
    <div className={`${c.bar} ${className || ''}`} data-nocopy="1">
      <button type="button" className={c.btn} title={labels.copy} aria-label={labels.copy} disabled={!!busy} onClick={run('copy', (tb) => T.copy(tb, opts))}>{icon('copy')}</button>
      {xlsxHref ? (
        <a className={c.btn} href={xlsxHref} download title={labels.xlsx} aria-label={labels.xlsx}>{icon('xlsx')}</a>
      ) : (
        <button type="button" className={c.btn} title={labels.xlsx} aria-label={labels.xlsx} disabled={!!busy} onClick={run('xlsx', (tb) => T.downloadXlsx(tb, opts))}>{icon('xlsx')}</button>
      )}
      <button type="button" className={c.btn} title={labels.sheet} aria-label={labels.sheet} disabled={!!busy} onClick={run('sheet', (tb) => T.openSheet(tb, opts))}>{icon('sheet')}</button>
      {msg ? <span className={`${c.msg} ${msg.bad ? c.bad : ''}`}>{msg.text}</span> : null}
    </div>
  );
}
