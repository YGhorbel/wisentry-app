import { Icon } from "@/components/ui/Icon";
import { Section, SectionHead } from "@/components/ui/Section";

export function Community() {
  return (
    <Section tone="dark" id="community" titleId="community-title">
      <SectionHead eyebrow="Community and referrals" titleId="community-title" title="Free to use. Share it to unlock more.">
        <p>Wisentry asks for no money. Refer other founders and join the community to unlock more free usage, resources and perks.</p>
      </SectionHead>
      <ol className="flow">
        <li className="od-row"><Icon name="userPlus" /><span className="od-fill">Refer other founders</span></li>
        <li className="od-row"><Icon name="users" /><span className="od-fill">Join the community</span></li>
        <li className="od-row"><Icon name="gift" /><span className="od-fill">Unlock more usage, resources and perks</span></li>
      </ol>
      <div className="ph-row">
        <p className="ph">[PLACEHOLDER: perks]</p>
        <p className="ph">[PLACEHOLDER: how referrals unlock usage]</p>
      </div>
    </Section>
  );
}
