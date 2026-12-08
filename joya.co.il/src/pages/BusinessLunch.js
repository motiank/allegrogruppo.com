import { Btn, Section, SectionTitle } from '../components/ui.js';

export default function BusinessLunch({ words, menu, branches }) {
  return (
    <>
      <Section className="page-top" tone="mint">
        <SectionTitle latin="Pranzo di lavoro" as="h1">{words.title}</SectionTitle>
        <p className="lead"><strong>{words.deal}</strong> {words.when}.</p>
        <p>{words.includes}</p>
        <p className="small">{words.notes}</p>
        <p className="small">בסניפים: {branches.map((b, i) => <span key={b.slug}>{i ? ', ' : ''}<a href={`/branches/${b.slug}`}>{b.city}</a></span>)}.</p>
      </Section>
      <Section narrow className="menu-body">
        {menu.sections.filter((s) => s.items.length || s.notes.length).map((s, i) => (
          <section key={i} className="menu-section">
            <h2 lang="it" dir="ltr">{s.title}</h2>
            {s.items.length ? (
              <ul className="dishes">
                {s.items.map((it, j) => (
                  <li key={j}><div className="dish-head"><span className="dish-name">{it.name}</span></div>{it.desc ? <p className="dish-desc">{it.desc}</p> : null}</li>
                ))}
              </ul>
            ) : null}
            {s.notes.map((n, k) => <p key={k} className="menu-note">{n}</p>)}
          </section>
        ))}
        <Btn href="/book">הזמינו שולחן</Btn>
      </Section>
    </>
  );
}
