import { SiteFooter, SiteHeader } from "../components/chrome";
import { HeroField } from "../components/heroes/hero-1-field";
import { BuiltOn } from "../components/landing/built-on";
import {
  BuildSection,
  FleetSection,
  HonestSection,
  HowSection,
  LatticeInterlude,
  ProblemSection,
  SectionIndex,
  StackSection,
  ToolkitSection,
} from "../components/landing/sections";

export default function LandingPage() {
  return (
    <>
      <SiteHeader />
      <main>
        <HeroField withField={false} />
        <BuiltOn />
        <SectionIndex />
        <ProblemSection />
        <LatticeInterlude />
        <ToolkitSection />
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
