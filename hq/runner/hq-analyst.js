// Joya Headquarter analyst — answers restaurant managers' questions and turns
// requests in words into proposed changes. Used by hq/runner (the runner), not by
// the committee loop. Two prompts: PLAN picks calculations and changes (JSON); WRITE
// turns the hub's computed results into the answer. Data numbers come from the hub's calculations; the model does the
// arithmetic on them when the question needs it (owner 2026-11-08), showing the inputs so the checker can verify it.
// Changing either prompt changes INSTRUCTIONS_VERSION (a hash), which is stored with
// every answer (meta.instructionsVersion), so each answer can be traced to its prompt.
//
// Since 2026-12-03 the text lives in runner/team/: shared.js (the hard rules and the general rules) and parts/*.js (one
// file per area). Every team member (runner/team/roster.js) gets the shared text + its own parts; the prompts exported
// here are the GM's = ALL the parts, the one analyst of before (the eval, the runner test and the smoke test use them).
// Edit the text in runner/team/, never here.
import { promptsFor } from './team/roster.js';

const gm = promptsFor('gm');

export const PLAN_PROMPT = gm.plan;
export const WRITE_PROMPT = gm.write;
export const INSTRUCTIONS_VERSION = gm.version;

export const AGENT_CONFIG = {
  id: 'joya-hq-analyst',
  label: 'Joya HQ analyst',
  systemPrompt: PLAN_PROMPT,
};
