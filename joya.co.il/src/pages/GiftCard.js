import { Btn, Section, SectionTitle } from '../components/ui.js';

export default function GiftCard({ giftCard }) {
  return (
    <Section className="page-top" narrow>
      <SectionTitle latin="Un regalo" as="h1">שובר מתנה</SectionTitle>
      <p className="lead">{giftCard.text} שובר מתנה לכל סניפי ג'ויה, דרך BUYME.</p>
      <Btn href={giftCard.url} external>לרכישה באתר BUYME</Btn>
      <div className="iframe-wrap">
        <iframe title="רכישת שובר מתנה – BUYME" src={giftCard.iframe} loading="lazy" />
      </div>
    </Section>
  );
}
