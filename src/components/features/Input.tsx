import { Icon } from "@/components/ui/Icon";
import { Section, SectionHead } from "@/components/ui/Section";

export function Input() {
  return (
    <Section tone="azure" id="how-it-works" titleId="input-title">
      <SectionHead eyebrow="How it works" titleId="input-title" title="Start with your website, or just describe it.">
        <p>Wisentry needs to understand what you build. Pick whichever way suits where you are.</p>
      </SectionHead>
      <div className="inputs">
        <article className="opt-card">
          <span className="tile"><Icon name="globe" /></span>
          <h3>I have a website</h3>
          <p>Paste your URL. AI reads your site to understand what you build.</p>
          <div className="mock" aria-hidden="true">
            <div className="mock-field"><span className="mock-label">Your website URL</span><span className="mock-box">https://yourstartup.com</span></div>
          </div>
        </article>
        <p className="or" aria-hidden="true">or</p>
        <article className="opt-card">
          <span className="tile"><Icon name="pencil" /></span>
          <h3>I&apos;m still building</h3>
          <p>No site yet? Describe your startup in a few fields.</p>
          <div className="mock" aria-hidden="true">
            <div className="mock-field"><span className="mock-label">Startup name <span className="opt">(optional)</span></span><span className="mock-box">&nbsp;</span></div>
            <div className="mock-field"><span className="mock-label">Industry</span><span className="mock-box">Choose an industry</span></div>
            <div className="mock-field"><span className="mock-label">What you&apos;re building</span><span className="mock-box">&nbsp;</span></div>
            <div className="mock-field"><span className="mock-label">Problem you solve</span><span className="mock-box">&nbsp;</span></div>
          </div>
        </article>
      </div>
    </Section>
  );
}
