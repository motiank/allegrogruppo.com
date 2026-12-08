import { Btn, Pic, Section, SectionTitle } from '../components/ui.js';
import BranchBoard from '../components/BranchBoard.js';

export default function Home({ home, branches, homeImages, chef }) {
  const h = homeImages || {};
  return (
    <>
      <section className="hero">
        <Pic img={h.hero} alt="" sizes="100vw" loading="eager" fetchpriority="high" className="hero-pic" />
        <div className="wrap hero-body">
          <h1>{home.heroTitle}</h1>
          <p>{home.heroText}</p>
          <div className="actions">
            <Btn href="/book">הזמינו שולחן</Btn>
            <Btn href="#branches" kind="light">לרשימת הסניפים</Btn>
          </div>
        </div>
      </section>

      {home.news ? <p className="notice"><span className="wrap">{home.news}</span></p> : null}

      <Section id="branches" tone="mint">
        <SectionTitle latin="Le nostre case">הסניפים שלנו</SectionTitle>
        <BranchBoard branches={branches} />
      </Section>

      <Section className="about">
        <div className="about-grid">
          <div className="about-text">
            <SectionTitle latin={home.about.latin}>{home.about.title}</SectionTitle>
            <p className="lead">{home.about.text}</p>
            <p className="motto">{home.about.motto}</p>
            <p className="chef">השף {chef}</p>
          </div>
          <div className="about-pics">
            <Pic img={h.salad} alt="סלט ירוק בקערה" sizes="(min-width: 900px) 30vw, 60vw" />
            <Pic img={h.neon} alt="חלל המסעדה" sizes="(min-width: 900px) 30vw, 60vw" />
            <Pic img={h.dessert} alt="קינוחים" sizes="(min-width: 900px) 30vw, 60vw" />
          </div>
        </div>
      </Section>

      <Section tone="green" className="events-teaser">
        <div className="split">
          <div>
            <SectionTitle latin="Festa">{home.events.title}</SectionTitle>
            <p className="lead">{home.events.text}</p>
            <div className="actions">
              <Btn href="/events" kind="light">לפרטים ולהשארת פנייה</Btn>
              <Btn href="/menus/joya-events-menus.pdf" kind="ghost-light" external>תפריטי אירועים לדוגמה</Btn>
            </div>
          </div>
          <Pic img={h.cheers} alt="הרמת כוסית" sizes="(min-width: 900px) 45vw, 100vw" className="split-pic" />
        </div>
      </Section>

      <Section className="quick">
        <ul className="quick-links">
          {home.quickLinks.map((q) => (
            <li key={q.href}>
              <a href={q.href}>
                <h3>{q.title}</h3>
                <p>{q.text}</p>
              </a>
            </li>
          ))}
        </ul>
      </Section>

      <Section tone="mint" id="reviews">
        <SectionTitle latin="Gli ospiti raccontano">לקוחות מספרים</SectionTitle>
        <ul className="reviews">
          {home.reviews.map((r, i) => (
            <li key={i}>
              <blockquote>
                <p>{r.text}</p>
                <footer>{r.name}{r.when ? `, ${r.when}` : ''}<span>{r.branch}</span></footer>
              </blockquote>
            </li>
          ))}
        </ul>
      </Section>

      <Section className="gift">
        <div className="gift-row">
          <div>
            <h2>שובר מתנה</h2>
            <p>המתנה המושלמת לאהובים שלכם: שובר לכל סניפי ג'ויה.</p>
          </div>
          <Btn href="/gift-card">לרכישת שובר מתנה</Btn>
        </div>
      </Section>
    </>
  );
}
