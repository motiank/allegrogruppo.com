import { useState } from 'react';

// One form for the three kinds of leads: a question to a branch, an event, a job.
// Posts JSON to /api/lead (server/leads.js). Works without JavaScript too: the
// browser then posts the same fields as a normal form and gets a JSON reply.
export default function LeadForm({ kind, title, branches = [], positions = [], defaultBranch = '', submitLabel = 'שליחה', note }) {
  const [state, setState] = useState('idle'); // idle | sending | ok | error
  const [error, setError] = useState('');
  const onSubmit = async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const data = Object.fromEntries(new FormData(form).entries());
    data.consent = form.consent?.checked === true;
    data.kind = kind;
    data.page = typeof location !== 'undefined' ? location.pathname : '';
    setState('sending'); setError('');
    try {
      const res = await fetch('/api/lead', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });
      const out = await res.json().catch(() => ({}));
      if (res.ok && out.ok) { setState('ok'); form.reset(); }
      else { setState('error'); setError(out.error === 'too many' ? 'נשלחו יותר מדי פניות מהמחשב הזה. נסו שוב מאוחר יותר.' : 'השליחה לא הצליחה. בדקו את הפרטים ונסו שוב.'); }
    } catch {
      setState('error'); setError('אין חיבור לשרת כרגע. נסו שוב בעוד רגע.');
    }
  };
  if (state === 'ok') {
    return (
      <div className="form-done" role="status">
        <h3>הפנייה נשלחה</h3>
        <p>תודה, נחזור אליכם בהקדם.</p>
        <button type="button" className="btn btn-outline btn-sm" onClick={() => setState('idle')}>שליחת פנייה נוספת</button>
      </div>
    );
  }
  return (
    <form className="lead-form" method="post" action="/api/lead" onSubmit={onSubmit}>
      {title ? <h3>{title}</h3> : null}
      <input type="hidden" name="kind" value={kind} />
      <div className="field-row">
        <label>שם<input name="name" required maxLength={120} autoComplete="name" /></label>
        <label>טלפון<input name="phone" type="tel" required maxLength={40} autoComplete="tel" dir="ltr" /></label>
      </div>
      <label>אימייל<input name="email" type="email" maxLength={160} autoComplete="email" dir="ltr" /></label>
      {kind === 'event' ? (
        <div className="field-row">
          <label>מספר אורחים<input name="guests" inputMode="numeric" maxLength={10} /></label>
          <label>תאריך האירוע<input name="date" type="date" /></label>
        </div>
      ) : null}
      {positions.length ? (
        <label>משרה
          <select name="position" required defaultValue="">
            <option value="" disabled>בחרו משרה</option>
            {positions.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        </label>
      ) : null}
      {branches.length ? (
        <label>סניף
          <select name="branch" required defaultValue={defaultBranch}>
            <option value="" disabled>בחרו סניף</option>
            {branches.map((b) => <option key={b} value={b}>{b}</option>)}
          </select>
        </label>
      ) : <input type="hidden" name="branch" value={defaultBranch} />}
      <label>{kind === 'job' ? 'משהו להוסיף?' : 'הודעה'}<textarea name="message" rows={4} maxLength={2000} /></label>
      <label className="honey" aria-hidden="true">שדה נוסף<input name="extra_field" tabIndex={-1} autoComplete="off" /></label>
      <label className="consent">
        <input type="checkbox" name="consent" required />
        <span>קראתי את <a href="/privacy" target="_blank" rel="noopener">מדיניות הפרטיות</a> ואני מאשר/ת</span>
      </label>
      {note ? <p className="form-note">{note}</p> : null}
      {state === 'error' ? <p className="form-error" role="alert">{error}</p> : null}
      <button type="submit" className="btn btn-primary" disabled={state === 'sending'}>{state === 'sending' ? 'שולח…' : submitLabel}</button>
    </form>
  );
}
