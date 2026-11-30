import type { ReactNode } from "react";
import { PreviewGate } from "@/lib/previews";

export default function Layout({ children }: { children: ReactNode }) {
  return <PreviewGate>{children}</PreviewGate>;
}
