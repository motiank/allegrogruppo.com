// Where the chat's memory starts (owner 2026-12-31: "the screen does not show where the AI's memory window ends"). The AI reads the
// last `max` answered questions of the last `hours` hours (src/services/ai.js HISTORY_MAX / HISTORY_HOURS, given to the client by
// GET /joya/ai/status → memory); the chat draws a thin line above the oldest question the AI still remembers. Pure.

const notRemembered = (r) => !!(r.meta?.choice || r.meta?.teamMap || r.meta?.requestMap);

/**
 * @param {Array<{ id, status, createdAt, meta? }>} items  the chat's questions, any order
 * @param {{ max: number, hours: number, now?: number }} memory
 * @returns {number|null} the id of the oldest question inside the memory window, or null when nothing is remembered
 */
export function memoryStartId(items, { max = 8, hours = 12, now = Date.now() } = {}) {
  const since = now - hours * 3600_000;
  const remembered = (items || [])
    .filter((r) => r && r.status === 'ANSWERED' && !notRemembered(r) && r.createdAt && new Date(r.createdAt).getTime() >= since)
    .sort((a, b) => b.id - a.id)
    .slice(0, max);
  return remembered.length ? remembered[remembered.length - 1].id : null;
}

/**
 * The threads of a chat (owner 2027-01-01: a reply to an answer joins its box): the requests grouped by `meta.threadRoot` (a request
 * with none is its own root), each group ascending by id, the groups ordered by their newest request — so the thread just replied to
 * sits last, next to the field.
 * @param {Array<{ id, meta? }>} items  any order
 * @returns {Array<Array>} the groups
 */
export function groupThreads(items) {
  const byRoot = new Map();
  for (const r of [...(items || [])].filter(Boolean).sort((a, b) => a.id - b.id)) {
    const root = r.meta?.threadRoot ?? r.id;
    if (!byRoot.has(root)) byRoot.set(root, []);
    byRoot.get(root).push(r);
  }
  return [...byRoot.values()].sort((a, b) => a[a.length - 1].id - b[b.length - 1].id);
}
