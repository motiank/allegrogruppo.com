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
