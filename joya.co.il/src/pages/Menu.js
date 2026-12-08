import { Btn, Section, SectionTitle } from '../components/ui.js';

export default function Menu({ branch: b, menu, pdfs, businessLunch }) {
  const sections = menu.sections.filter((s) => s.items.length || s.notes.length);
  const anchor = (t, i) => `s-${i}`;
  const hasPrices = sections.some((s) => s.items.some((it) => it.price));
  return (
    <>
      <Section className="page-top menu-head">
        <SectionTitle latin="Il menu" as="h1">{b.name} – תפריט</SectionTitle>
        <p className="menu-sub"><a href={`/branches/${b.slug}`}>לעמוד הסניף</a>{b.kosher ? <span> · {b.kosher}</span> : null}</p>
        {businessLunch ? (
          <p className="callout">עסקיות צהריים: {businessLunch.deal}, {businessLunch.days}. {businessLunch.notes.join('. ')}.</p>
        ) : null}
        {pdfs?.length ? (
          <p className="menu-pdfs">
            {pdfs.map((m) => <Btn key={m.href} href={m.href} kind="ghost" className="btn-sm" external>{m.label} (PDF)</Btn>)}
          </p>
        ) : null}
        {menu.notes?.length ? menu.notes.map((n, i) => <p key={i} className="small">{n}</p>) : null}
      </Section>

      <nav className="menu-nav" aria-label="חלקי התפריט">
        <div className="wrap">
          <ul>
            {sections.map((s, i) => <li key={i}><a href={`#${anchor(s.title, i)}`} lang="it" dir="ltr">{s.title || 'תפריט'}</a></li>)}
          </ul>
        </div>
      </nav>

      <Section className="menu-body" narrow>
        {sections.map((s, i) => (
          <section key={i} id={anchor(s.title, i)} className="menu-section">
            <h2 lang="it" dir="ltr">{s.title}</h2>
            {s.items.length ? (
              <ul className="dishes">
                {s.items.map((it, j) => (
                  <li key={j}>
                    <div className="dish-head">
                      <span className="dish-name">{it.name}</span>
                      {it.price ? <span className="dish-price" dir="ltr">{it.price}</span> : null}
                    </div>
                    {it.desc ? <p className="dish-desc">{it.desc}</p> : null}
                  </li>
                ))}
              </ul>
            ) : null}
            {s.notes.map((n, k) => <p key={k} className="menu-note">{n}</p>)}
          </section>
        ))}
        {hasPrices ? <p className="small">המחירים בשקלים חדשים וכוללים מע"מ. התפריט עשוי להשתנות.</p> : <p className="small">התפריט עשוי להשתנות. למחירים פנו לסניף.</p>}
      </Section>
    </>
  );
}
