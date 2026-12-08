import { Btn, Pic, Phone, Section, SectionTitle } from '../components/ui.js';
import LeadForm from '../components/LeadForm.js';

export default function Events({ events, branches, homeImages }) {
  const h = homeImages || {};
  const eventBranches = branches.filter((b) => b.actions?.event || b.slug === 'raanana' || b.slug === 'modiin');
  return (
    <>
      <section className="branch-hero events-hero">
        <Pic img={h.bartender} alt="" sizes="100vw" loading="eager" fetchpriority="high" className="hero-pic" />
        <div className="wrap hero-body">
          <p className="latin" lang="it" dir="ltr">{events.quote}</p>
          <h1>{events.title}</h1>
          <p>{events.quoteHe}</p>
        </div>
      </section>

      <Section className="events-intro">
        <div className="split split-text">
          <div>
            {events.text.map((p, i) => <p key={i} className={i === 0 ? 'lead' : ''}>{p}</p>)}
            <p className="callout">לפרטים נוספים: {events.contact.name} <Phone phone={events.contact.phone} /></p>
            <Btn href={events.menusPdf} kind="ghost" external>תפריטי אירועים לדוגמה (PDF)</Btn>
          </div>
          <div className="event-form">
            <LeadForm kind="event" title="חוגגים אירוע? השאירו פרטים ונחזור אליכם" branches={events.formBranches} submitLabel="שליחת פנייה" />
          </div>
        </div>
      </Section>

      <Section tone="mint">
        <SectionTitle latin="Dove">בחרו סניף לאירוע הבא שלכם</SectionTitle>
        <ul className="event-branches">
          {eventBranches.map((b) => (
            <li key={b.slug}>
              <a href={`/branches/${b.slug}`}>
                <Pic img={b.image} alt="" sizes="(min-width: 900px) 22vw, 45vw" />
                <span className="eb-name">{b.name}</span>
                {b.tag ? <span className="eb-tag">{b.tag}</span> : null}
              </a>
              {b.actions?.event ? <Btn href={b.actions.event} kind="ghost" className="btn-sm" external>פרטי אירועים</Btn> : null}
            </li>
          ))}
        </ul>
      </Section>

      <Section>
        <SectionTitle latin="Grazie">מה מספרים עלינו?</SectionTitle>
        <ul className="reviews">
          {events.testimonials.map((t, i) => (
            <li key={i}><blockquote><p>{t.text}</p><footer>{t.name}<span>{t.when}</span></footer></blockquote></li>
          ))}
        </ul>
        <p className="coordinator">אשמח לעמוד לשירותכם בכל עת, {events.coordinator.name}, {events.coordinator.title}, <Phone phone={events.coordinator.phone} /></p>
      </Section>
    </>
  );
}
