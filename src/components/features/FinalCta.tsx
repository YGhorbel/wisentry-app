import Image from "next/image";
import { Button } from "@/components/ui/Button";
import { Section } from "@/components/ui/Section";

export function FinalCta() {
  return (
    <Section tone="azure" className="final" titleId="final-title">
      <div className="logo">
        <Image src="/brand/wisentry-logo-white.svg" alt="Wisentry" width={491} height={112} unoptimized />
      </div>
      <h2 id="final-title">Find out where your users are.</h2>
      <p>Enter your website or describe what you are building. No account needed for your first preview.</p>
      <p><span className="soon">Preview is coming soon</span></p>
      <Button href="/#preview" variant="white">Try the free preview</Button>
    </Section>
  );
}
