import { Btn, Pic, Tag, Section, SectionTitle } from '../components/ui.js';

export default function Delivery({ branches, deliveryMenu }) {
  const withLinks = branches.filter((b) => b.actions?.delivery || b.actions?.pickup);
  return (
    <>
      <Section className="page-top" tone="mint">
        <SectionTitle latin="A casa tua" as="h1">משלוחים ואיסוף עצמי</SectionTitle>
        <p className="lead">לא חייבים לצאת מהבית בשביל ליהנות מארוחה מפנקת. בחרו סניף:</p>
        <ul className="delivery-list">
          {withLinks.map((b) => (
            <li key={b.slug}>
              <Pic img={b.image} alt="" sizes="(min-width: 900px) 20vw, 40vw" />
              <div>
                <h2>{b.name}{b.tag ? <Tag>{b.tag}</Tag> : null}</h2>
                <p>{b.address}</p>
                {b.hours.find((x) => x.label === 'משלוחים') ? <p className="small">משלוחים: {b.hours.find((x) => x.label === 'משלוחים').value}</p> : null}
                <div className="actions actions-sm">
                  {b.actions.delivery ? <Btn href={b.actions.delivery} external>הזמינו משלוח</Btn> : null}
                  {b.actions.pickup ? <Btn href={b.actions.pickup} kind="outline" external>{b.actions.pickupLabel || 'איסוף עצמי'}</Btn> : null}
                </div>
              </div>
            </li>
          ))}
        </ul>
      </Section>
      <Section narrow className="menu-body">
        <SectionTitle latin="Il menu">תפריט משלוחים</SectionTitle>
        {deliveryMenu.sections.map((s, i) => (
          <section key={i} className="menu-section">
            <h2 lang="it" dir="ltr">{s.title}</h2>
            <ul className="dishes">
              {s.items.map((it, j) => (
                <li key={j}>
                  <div className="dish-head"><span className="dish-name">{it.name}</span>{it.price ? <span className="dish-price" dir="ltr">{it.price}</span> : null}</div>
                  {it.desc ? <p className="dish-desc">{it.desc}</p> : null}
                </li>
              ))}
            </ul>
          </section>
        ))}
        <p className="small">תפריט המשלוחים משתנה בין הסניפים. המחירים הסופיים מופיעים באתר ההזמנות של הסניף.</p>
      </Section>
    </>
  );
}
