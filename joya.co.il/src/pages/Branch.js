import { Btn, Pic, Tag, Phone, Actions, Section, SectionTitle, Hours } from '../components/ui.js';
import Gallery from '../components/Gallery.js';
import LeadForm from '../components/LeadForm.js';

export default function Branch({ branch: b, menu, giftCard }) {
  const [cover, ...rest] = b.images;
  return (
    <>
      <section className="branch-hero">
        <Pic img={cover} alt="" sizes="100vw" loading="eager" fetchpriority="high" className="hero-pic" />
        <div className="wrap hero-body">
          <p className="latin" lang="en" dir="ltr">{b.latin}</p>
          <h1>{b.name}</h1>
          {b.kosher ? <Tag tone="light">{b.kosher}</Tag> : null}
        </div>
      </section>

      <Section className="branch-facts">
        <div className="facts-grid">
          <div className="facts">
            <h2 className="sr-only">פרטי הסניף</h2>
            <p className="fact"><strong>כתובת</strong><span>{b.address}</span><a href={b.waze} target="_blank" rel="noopener">ניווט עם Waze</a></p>
            <p className="fact"><strong>טלפון</strong><Phone phone={b.phone} /></p>
            <div className="fact"><strong>שעות פעילות</strong><Hours hours={b.hours} /></div>
            {b.note ? <p className="fact-note">{b.note}</p> : null}
            {b.deliveryNote ? <p className="fact-note">{b.deliveryNote}</p> : null}
            {b.noVouchers ? <p className="fact-note">לא מקבלים שוברים.</p> : null}
          </div>
          <div className="facts-side">
            <Actions branch={b} />
            <ul className="menu-links">
              {b.menus.map((m) => (
                <li key={m.href}><Btn href={m.href} kind="ghost" external={m.href.endsWith('.pdf')}>{m.label}{m.href.endsWith('.pdf') ? ' (PDF)' : ''}</Btn></li>
              ))}
            </ul>
          </div>
        </div>
      </Section>

      {b.businessLunch ? (
        <Section tone="mint" className="lunch">
          <div className="lunch-box">
            <SectionTitle latin="Pranzo">עסקיות צהריים</SectionTitle>
            <p className="lead">{b.businessLunch.deal}, {b.businessLunch.days}.</p>
            <p className="small">{b.businessLunch.notes.join(' · ')}</p>
            <Btn href="/business-lunch" kind="ghost">לתפריט העסקיות</Btn>
          </div>
        </Section>
      ) : null}

      <Section className="branch-intro" narrow>
        <SectionTitle latin="La storia">על הסניף</SectionTitle>
        {b.intro.map((p, i) => <p key={i} className={i === 0 ? 'lead' : ''}>{p}</p>)}
        {b.eventsNote ? <p className="callout">{b.eventsNote}</p> : null}
      </Section>

      {menu?.sections?.length ? (
        <Section tone="mint" className="taste">
          <SectionTitle latin="Assaggio">טעימה מהתפריט</SectionTitle>
          <ul className="taste-list">
            {menu.sections.filter((s) => s.items.length).slice(0, 4).map((s) => (
              <li key={s.title}>
                <h3 lang="it" dir="ltr">{s.title}</h3>
                <p>{s.items.slice(0, 4).map((it) => it.name).join(' · ')}</p>
              </li>
            ))}
          </ul>
          <Btn href={`/branches/${b.slug}/menu`}>לתפריט המלא</Btn>
        </Section>
      ) : null}

      {rest.length ? (
        <Section className="branch-gallery">
          <SectionTitle latin="Galleria">תמונות מהסניף</SectionTitle>
          <Gallery images={rest} name={b.name} />
        </Section>
      ) : null}

      <Section tone="green" className="gift-strip">
        <div className="gift-row">
          <p>{giftCard.text} שובר מתנה לכל סניפי ג'ויה.</p>
          <Btn href="/gift-card" kind="light">לרכישת שובר</Btn>
        </div>
      </Section>

      <Section className="contact" narrow id="contact">
        <SectionTitle latin="Scrivici">צרו קשר – {b.name}</SectionTitle>
        <LeadForm kind="contact" defaultBranch={b.name} submitLabel="שליחה" />
      </Section>
    </>
  );
}
