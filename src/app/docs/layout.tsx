import type { Metadata } from "next";
import { DocsShell } from "../../components/docs/shell";

export const metadata: Metadata = {
  title: { template: "%s · Qorva Docs", default: "Qorva Docs" },
  description:
    "How Qorva replays QoreChain rollups from their L1 inbox, verifies settlement receipts and anchors, and how to run it yourself.",
};

export default function DocsLayout({ children }: { children: React.ReactNode }) {
  return <DocsShell>{children}</DocsShell>;
}
