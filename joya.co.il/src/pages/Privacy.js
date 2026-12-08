import { Section, SectionTitle } from '../components/ui.js';

export default function Privacy({ privacy }) {
  return (
    <Section className="page-top prose" narrow>
      <SectionTitle latin="Privacy" as="h1">{privacy.title}</SectionTitle>
      {privacy.sections.map((s, i) => (
        <section key={i}>
          {s.title ? <h2>{s.title}</h2> : null}
          {s.paragraphs.map((p, j) => <p key={j}>{p}</p>)}
          {s.list ? <ul>{s.list.map((x, k) => <li key={k}>{x}</li>)}</ul> : null}
          {s.after ? s.after.map((p, j) => <p key={`a${j}`}>{p}</p>) : null}
        </section>
      ))}
      <p className="small">{privacy.updated}</p>
    </Section>
  );
}
