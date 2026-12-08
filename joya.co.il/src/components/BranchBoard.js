import { Pic, Tag, Actions } from './ui.js';

// The branch list: one big row per branch. City first, then the facts you need
// to choose, then what you can do there. On a phone every row becomes a card.
export default function BranchBoard({ branches, compact }) {
  return (
    <ol className={`board ${compact ? 'board-compact' : ''}`}>
      {branches.map((b) => (
        <li key={b.slug} className="board-row">
          <a className="board-pic" href={`/branches/${b.slug}`} tabIndex={-1} aria-hidden="true">
            <Pic img={b.image} alt="" sizes="(min-width: 900px) 260px, 100vw" />
          </a>
          <div className="board-main">
            <h3 className="board-name">
              <a href={`/branches/${b.slug}`}>{b.city}</a>
              {b.area ? <span className="board-area">{b.area}</span> : null}
            </h3>
            <p className="board-facts">
              {b.tag ? <Tag>{b.tag}</Tag> : null}
              <span>{b.address}</span>
              {b.hours?.[0] ? <span className="board-hours">{b.hours[0].label === 'מסעדה' ? '' : `${b.hours[0].label} `}{b.hours[0].value}</span> : null}
            </p>
          </div>
          <div className="board-actions">
            <Actions branch={b} size="sm" />
            <a className="board-more" href={`/branches/${b.slug}`}>לעמוד הסניף</a>
          </div>
        </li>
      ))}
    </ol>
  );
}
