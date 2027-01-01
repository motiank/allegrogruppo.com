// A failed request's error in the user's words (owner 2026-12-31, after a bookkeeper saw the raw English "claude error: Failed to
// authenticate: OAuth session expired" twice, and a 150-second timeout gave a bare "לא התקבלה תשובה"). Pure: the server keeps the
// raw text in `error`; the chat maps it to ONE kind, shows the kind's Hebrew line and a "send again" button, and keeps the raw text
// behind a small "details". Shared by the client (AskBox.js) and the tests.

/** @returns {'login'|'runner'|'timeout'|'model'|'access'|'other'} */
export function errorKind(error) {
  const e = String(error || '');
  if (!e) return 'other';
  if (/authenticat|oauth|not logged in|\blogin\b|invalid api key|\b401\b/i.test(e)) return 'login';
  if (/no answer from the AI runner|runner/i.test(e)) return 'runner';
  if (/timed out|did not answer within|in time|timeout|ETIMEDOUT/i.test(e)) return 'timeout';
  if (/forbidden|no access|not allowed|chain admin only|FORBIDDEN/i.test(e)) return 'access';
  if (/json|unexpected token|model|no task answered|the CEO|planner|claude/i.test(e)) return 'model';
  return 'other';
}

/** Can the user fix it by sending the question again? (a login or a runner problem needs the admin first) */
export const retryable = (kind) => kind !== 'access';
