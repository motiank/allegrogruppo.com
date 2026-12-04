// /chat — THE chat of the app (owner 2026-12-05: "remove all the sections and have only one: chat"): one ChatArea for every user; the
// CEO of the AI team reads every question and gives the members their tasks, the user's access filters the calculations. The old
// areas (/stock, /people, /performance, /gm, /bank, /accounting, /legal) are gone; their routes send to /chat. The detailed pages
// still exist under Tools. The ask field suggests questions: 5 for everyone, 6 more for the chain admin.
import React from 'react';
import { useT } from '../i18n/index.js';
import { useJoya } from '../context.js';
import ChatArea from '../ChatArea.js';
import { Page } from '../ui.js';

// area → context id of the chat (src/services/ai.js AREAS) and how many suggestions its strings have
export const AREAS = {
  chat: { id: 8, suggestions: 5, adminSuggestions: 6 },
};

export default function Area({ area = 'chat' }) {
  const { t } = useT();
  const j = useJoya();
  const a = AREAS[area];
  const n = a.suggestions + (j.me?.isAdmin ? a.adminSuggestions || 0 : 0);
  const suggestions = Array.from({ length: n }, (_, i) => t(`joya.area.${area}.s${i + 1}`));
  // the section's name is in the middle of the top bar (JoyaApp.js), not on the page
  return (
    <Page>
      <ChatArea
        key={area}
        contextId={a.id}
        locationId={j.locationId}
        title={t('joya.area.askTitle')}
        intro={t(`joya.area.${area}.intro`)}
        suggestions={suggestions}
      />
    </Page>
  );
}
