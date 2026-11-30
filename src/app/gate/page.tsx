import type { Metadata } from "next";
import { Suspense } from "react";
import { GateForm } from "./gate-form";

export const metadata: Metadata = {
  title: "Sign in · Qorva",
  robots: { index: false, follow: false },
};

export default function GatePage() {
  return (
    <Suspense>
      <GateForm />
    </Suspense>
  );
}
