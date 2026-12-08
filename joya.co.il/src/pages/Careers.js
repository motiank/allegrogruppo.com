import { Pic, Section, SectionTitle } from '../components/ui.js';
import LeadForm from '../components/LeadForm.js';

export default function Careers({ careers, branches, homeImages }) {
  const h = homeImages || {};
  return (
    <>
      <Section className="page-top">
        <div className="split split-text">
          <div>
            <SectionTitle latin="Lavora con noi" as="h1">{careers.title}</SectionTitle>
            {careers.text.map((p, i) => <p key={i} className={i === 0 ? 'lead' : ''}>{p}</p>)}
            <p className="callout">{careers.conditions}</p>
            <div className="about-pics careers-pics">
              <Pic img={h['careers-1']} alt="" sizes="30vw" />
              <Pic img={h['careers-2']} alt="" sizes="30vw" />
              <Pic img={h['careers-4']} alt="" sizes="30vw" />
            </div>
          </div>
          <div className="event-form">
            <LeadForm kind="job" title="להגשת מועמדות מלאו את הפרטים" positions={careers.positions} branches={[...branches, careers.otherOption]} submitLabel="שליחת מועמדות" />
          </div>
        </div>
      </Section>
    </>
  );
}
