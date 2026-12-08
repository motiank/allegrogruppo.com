import { Section, SectionTitle } from '../components/ui.js';
import BranchBoard from '../components/BranchBoard.js';

export default function Branches({ branches }) {
  return (
    <Section tone="mint" className="page-top">
      <SectionTitle latin="Le nostre case" as="h1">הסניפים שלנו</SectionTitle>
      <BranchBoard branches={branches} />
    </Section>
  );
}
