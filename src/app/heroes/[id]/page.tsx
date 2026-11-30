import { HeroPreview } from "../../../components/heroes/hero-preview";

export const metadata = { title: "Hero concepts · Qorva" };

export default async function HeroOption({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <HeroPreview id={id} />;
}
