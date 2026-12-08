import { Btn, Pic, Tag, Phone, Section, SectionTitle } from '../components/ui.js';

export default function Book({ branches }) {
  return (
    <Section className="page-top" tone="mint">
      <SectionTitle latin="Prenota un tavolo" as="h1">בחרו סניף להזמנת שולחן</SectionTitle>
      <ul className="book-list">
        {branches.map((b) => (
          <li key={b.slug}>
            <a className="book-pic" href={`/branches/${b.slug}`} tabIndex={-1} aria-hidden="true"><Pic img={b.image} alt="" sizes="(min-width: 900px) 20vw, 40vw" /></a>
            <div>
              <h2><a href={`/branches/${b.slug}`}>{b.name}</a>{b.tag ? <Tag>{b.tag}</Tag> : null}</h2>
              <p>{b.address}</p>
              {b.actions?.reserve
                ? <Btn href={b.actions.reserve} external>הזמינו שולחן</Btn>
                : <p className="small">להזמנת מקום התקשרו: <Phone phone={b.phone} /></p>}
            </div>
          </li>
        ))}
      </ul>
    </Section>
  );
}
