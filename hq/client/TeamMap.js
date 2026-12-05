// The drawing of the AI team under the team's answer about itself (meta.teamMap; owner 2026-12-04: "transparent — if I'm asking to map
// the team it should answer, and even use graphics"). One SVG that scales to the chat's width (viewBox, no horizontal scroll): the
// question → routing by the words → the five members in their teams → the data step (Sonnet) and the assessment step (Opus) → the
// answer with its badge. The member facts are lib/teamMap.js MEMBERS; the words are i18n keys joya.teamMap.*.
import React from 'react';
import { createUseStyles, useTheme } from 'react-jss';
import { useT } from './i18n/index.js';
import { MEMBERS, MEMBER_IDS } from '../lib/teamMap.js';

const useStyles = createUseStyles((theme) => ({
  wrap: { marginTop: '0.6rem', border: `1px solid ${theme.border}`, borderRadius: 8, padding: '0.5rem 0.6rem', background: theme.surface },
  title: { fontSize: '0.8rem', fontWeight: 650, marginBottom: '0.3rem' },
  svg: { display: 'block', width: '100%', height: 'auto', fontFamily: 'inherit' },
  legend: { fontSize: '0.7rem', color: theme.textSecondary, marginTop: '0.3rem' },
}));

const W = 760;
const TEAMS = ['management', 'analytics', 'accounting', 'legal'];

export default function TeamMap() {
  const theme = useTheme();
  const c = useStyles(theme);
  const { t, lang, dir } = useT();
  const l = lang === 'en' ? 'en' : 'he';
  const ink = theme.text;
  const soft = theme.textSecondary;
  const line = theme.border;
  const blue = theme.primary;
  const fill = theme.background;
  // a box with one or two centred lines of text
  const Box = ({ x, y, w, h, a, b, stroke = line, dash = false, bold = false }) => (
    <g>
      <rect x={x} y={y} width={w} height={h} rx={8} fill={fill} stroke={stroke} strokeWidth={stroke === blue ? 1.8 : 1.1} strokeDasharray={dash ? '4 3' : undefined} />
      <text x={x + w / 2} y={b ? y + h / 2 - 3 : y + h / 2 + 4} textAnchor="middle" fill={ink} fontSize={12} fontWeight={bold ? 650 : 500}>
        {a}
      </text>
      {b ? (
        <text x={x + w / 2} y={y + h / 2 + 13} textAnchor="middle" fill={soft} fontSize={10}>
          {b}
        </text>
      ) : null}
    </g>
  );
  const Arrow = ({ x1, y1, x2, y2 }) => <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={soft} strokeWidth={1.2} markerEnd="url(#teamArrow)" />;

  // the members: five boxes in a row, grouped by team; RTL puts the GM on the right
  const ids = dir === 'rtl' ? [...MEMBER_IDS].reverse() : MEMBER_IDS;
  // a small gap inside a team, a wider one between teams (room for the consultation marker)
  const gaps = ids.map((id, i) => (i === 0 ? 0 : MEMBERS[id].team === MEMBERS[ids[i - 1]].team ? 8 : 24));
  const bw = (W - 20 - gaps.reduce((a, b) => a + b, 0)) / ids.length;
  const by = 170;
  const bh = 44;
  let cursor = 10;
  const boxes = ids.map((id, i) => {
    cursor += gaps[i] + (i ? bw : 0);
    return { id, m: MEMBERS[id], x: cursor };
  });
  const span = (team) => {
    const xs = boxes.filter((b) => b.m.team === team).map((b) => b.x);
    return { x: Math.min(...xs) - 4, w: Math.max(...xs) + bw + 4 - (Math.min(...xs) - 4) };
  };
  const experts = boxes.filter((b) => b.m.advice);
  // the legal writer (2026-12-05): no assessment — its own step, the document on Opus
  const drafter = boxes.find((b) => b.m.drafts) || null;
  const purple = '#7b4bb3';
  const ex = { x: Math.min(...experts.map((b) => b.x)), w: Math.max(...experts.map((b) => b.x)) + bw - Math.min(...experts.map((b) => b.x)) };
  const dataY = 262;
  const adviceY = 318;
  const mergeY = 374;
  const writerY = 426;
  const answerY = 480;

  return (
    <div className={c.wrap} dir={dir}>
      <div className={c.title}>{t('joya.teamMap.title')}</div>
      <svg className={c.svg} viewBox={`0 0 ${W} ${answerY + 50}`} role="img" aria-label={t('joya.teamMap.title')}>
        <defs>
          <marker id="teamArrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill={soft} />
          </marker>
        </defs>
        {/* the question */}
        <Box x={W / 2 - 110} y={8} w={220} h={34} a={t('joya.teamMap.question')} bold />
        <Arrow x1={W / 2} y1={42} x2={W / 2} y2={62} />
        {/* routing */}
        <Box x={W / 2 - 160} y={64} w={320} h={44} a={t('joya.teamMap.route')} b={t('joya.teamMap.routeSub')} dash />
        {boxes.map((b) => (
          <Arrow key={b.id} x1={W / 2} y1={108} x2={b.x + bw / 2} y2={by - 30} />
        ))}
        {/* the teams */}
        {TEAMS.map((team) => {
          const s = span(team);
          return (
            <g key={team}>
              <rect x={s.x} y={by - 28} width={s.w} height={bh + 36} rx={10} fill="none" stroke={line} strokeDasharray="3 3" />
              <text x={s.x + s.w / 2} y={by - 12} textAnchor="middle" fill={soft} fontSize={10}>
                {t(`joya.teamMap.team.${team}`)}
              </text>
            </g>
          );
        })}
        {boxes.map((b) => (
          <Box key={b.id} x={b.x} y={by} w={bw} h={bh} a={b.m.badge[l]} b={b.id === 'lawyer' ? t('joya.teamMap.lawyerSpecs') : undefined} stroke={b.m.advice ? blue : b.m.drafts ? purple : line} bold />
        ))}
        {/* the consultation: the analyst's judgement questions about the books or tax get the CPA's assessment (the two boxes are neighbours) */}
        {boxes.filter((b) => b.m.consults).map((b) => {
          const to = boxes.find((x) => x.id === b.m.consults);
          if (!to) return null;
          const [x1, x2] = b.x < to.x ? [b.x + bw, to.x] : [b.x, to.x + bw];
          const y = by + bh / 2;
          return (
            <g key={b.id}>
              <line x1={x1} y1={y} x2={x2} y2={y} stroke={blue} strokeWidth={1.4} strokeDasharray="3 2" />
              <text x={(x1 + x2) / 2} y={by + bh + 13} textAnchor="middle" fill={blue} fontSize={9}>
                {t('joya.teamMap.consult')}
              </text>
            </g>
          );
        })}
        {/* the data step: every member */}
        {boxes.map((b) => (
          <Arrow key={b.id} x1={b.x + bw / 2} y1={by + bh} x2={b.x + bw / 2} y2={dataY - 2} />
        ))}
        <Box x={10} y={dataY} w={W - 20} h={44} a={t('joya.teamMap.data')} b={t('joya.teamMap.dataSub')} />
        {/* the assessment step: the experts only */}
        <Arrow x1={ex.x + ex.w / 2} y1={dataY + 44} x2={ex.x + ex.w / 2} y2={adviceY - 2} />
        <Box x={ex.x} y={adviceY} w={ex.w} h={44} a={t('joya.teamMap.advice')} b={t('joya.teamMap.adviceSub')} stroke={blue} />
        {/* the drafting step: the legal writer only (the document goes to Drive; the chat can work on it directly) */}
        {drafter ? (
          <g>
            <Arrow x1={drafter.x + bw / 2} y1={dataY + 44} x2={drafter.x + bw / 2} y2={adviceY - 2} />
            <Box x={drafter.x} y={adviceY} w={bw} h={44} a={t('joya.teamMap.draft')} b={t('joya.teamMap.draftSub')} stroke={purple} />
          </g>
        ) : null}
        {/* the CEO collects and merges, the Writer composes, the answer (the CEO flow, 2026-12-05) */}
        <Arrow x1={W / 2} y1={adviceY + 44} x2={W / 2} y2={mergeY - 2} />
        <Box x={W / 2 - 170} y={mergeY} w={340} h={44} a={t('joya.teamMap.merge')} b={t('joya.teamMap.mergeSub')} dash />
        <Arrow x1={W / 2} y1={mergeY + 44} x2={W / 2} y2={writerY - 2} />
        <Box x={W / 2 - 170} y={writerY} w={340} h={44} a={t('joya.teamMap.writer')} b={t('joya.teamMap.writerSub')} />
        <Arrow x1={W / 2} y1={writerY + 44} x2={W / 2} y2={answerY - 2} />
        <Box x={W / 2 - 150} y={answerY} w={300} h={36} a={t('joya.teamMap.answer')} bold />
      </svg>
      <div className={c.legend}>{t('joya.teamMap.legend')}</div>
    </div>
  );
}
