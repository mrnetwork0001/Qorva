import { notFound } from "next/navigation";
import type { ReactNode } from "react";

/**
 * Early design previews (/legacy, /heroes/*) were never reviewed for the public site. In a
 * production build they render the normal 404 page; QORVA_SHOW_PREVIEWS=1 at build time shows them.
 */
export function PreviewGate({ children }: { children: ReactNode }) {
  if (process.env.NODE_ENV === "production" && process.env.QORVA_SHOW_PREVIEWS !== "1") notFound();
  return <>{children}</>;
}
