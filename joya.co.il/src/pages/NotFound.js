import { Btn, Section } from '../components/ui.js';

export default function NotFound() {
  return (
    <Section className="page-top" narrow>
      <h1>הדף לא נמצא</h1>
      <p className="lead">הכתובת הזו לא קיימת באתר. אפשר להמשיך לסניפים או לדף הבית.</p>
      <div className="actions"><Btn href="/branches">לסניפים</Btn><Btn href="/" kind="outline">לדף הבית</Btn></div>
    </Section>
  );
}
