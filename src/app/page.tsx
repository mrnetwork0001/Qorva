import { SiteFooter, SiteHeader } from "../components/chrome";
import { HeroField } from "../components/heroes/hero-1-field";
import {
  BuildSection,
  FleetSection,
  HonestSection,
  HowSection,
  ProblemSection,
  SectionIndex,
  StackSection,
} from "../components/landing/sections";

export default function LandingPage() {
  return (
    <>
      <SiteHeader />
      <main>
        <HeroField withField={false} />
        <SectionIndex />
        <ProblemSection />
        <HowSection />
        <FleetSection />
        <StackSection />
        <BuildSection />
        <HonestSection />
      </main>
      <SiteFooter />
    </>
  );
}
