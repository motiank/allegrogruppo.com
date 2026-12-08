import { Phone, Section, SectionTitle } from '../components/ui.js';

export default function Accessibility({ branches, siteText }) {
  return (
    <Section className="page-top" narrow>
      <SectionTitle latin="Accessibilità" as="h1">הסדרי נגישות</SectionTitle>
      <h2>פירוט אמצעי הנגישות בסניפינו</h2>
      <div className="access-list">
        {branches.map((b) => (
          <section key={b.slug} className="access-branch">
            <h3>{b.listed ? <a href={`/branches/${b.slug}`}>{b.name}</a> : b.name}</h3>
            <div className="access-cols">
              <div><h4>יש במסעדה</h4><ul>{b.accessibility.has.map((x) => <li key={x}>{x}</li>)}</ul></div>
              <div><h4>אין במסעדה</h4><ul>{b.accessibility.hasNot.map((x) => <li key={x}>{x}</li>)}</ul></div>
            </div>
            <p className="small">נציג נגישות: {b.accessibility.contact}, <Phone phone={b.accessibility.phone} />, <a href={`mailto:${b.accessibility.email}`} dir="ltr">{b.accessibility.email}</a></p>
          </section>
        ))}
      </div>
      <h2>נגישות באתר האינטרנט</h2>
      {siteText.map((p, i) => <p key={i}>{p}</p>)}
    </Section>
  );
}
