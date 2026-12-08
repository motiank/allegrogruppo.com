import { Section, SectionTitle } from '../components/ui.js';

export default function Blog({ posts }) {
  return (
    <Section className="page-top" narrow>
      <SectionTitle latin="Il blog" as="h1">הבלוג שלנו</SectionTitle>
      <ul className="post-list">
        {posts.map((p) => (
          <li key={p.slug}>
            <h2><a href={`/blog/${p.slug}`}>{p.title}</a></h2>
            <p>{p.excerpt}</p>
            <a className="more" href={`/blog/${p.slug}`}>לקריאה</a>
          </li>
        ))}
      </ul>
    </Section>
  );
}
