import { Section, SectionTitle } from '../components/ui.js';
import { isHeading } from '../lib/text.js';

export default function Post({ post, more }) {
  return (
    <>
      <Section className="page-top prose" narrow>
        <SectionTitle latin="Il blog" as="h1">{post.title}</SectionTitle>
        {post.body.map((line, i) => (isHeading(line) ? <h2 key={i}>{line.slice(3)}</h2> : <p key={i}>{line}</p>))}
      </Section>
      <Section tone="mint" narrow>
        <h2>עוד מהבלוג</h2>
        <ul className="post-list compact">
          {more.map((p) => <li key={p.slug}><a href={`/blog/${p.slug}`}>{p.title}</a></li>)}
        </ul>
      </Section>
    </>
  );
}
