/**
 * Who operates this deployment of Qorva. The legal pages read every value from here.
 *
 * FILL THESE IN before the site is public. A value still in [brackets] renders as a visible
 * "to be completed" marker on the page, so an unfinished policy can never look final.
 */
export const LEGAL = {
  /** The person or entity that runs the hosted Qorva service. */
  operator: "[Operator name]",
  /** Where people send questions and requests about these terms and their data. */
  contactEmail: "[contact email]",
  /** Where security reports go (can be the same address). */
  securityEmail: "[security contact email]",
  /** Law that governs the terms, and the courts that hear disputes. */
  jurisdiction: "[jurisdiction]",
  /** The hosting provider of the public deployment, and how long its request logs are kept. */
  hostingProvider: "[hosting provider]",
  logRetention: "[log retention period]",
  /**
   * "draft" while these pages are still being written: every legal page then says so at the top,
   * shows "Draft" instead of an effective date, and the footer marks the links. Set "final" when done.
   */
  status: "draft" as "draft" | "final",
  /** Date these documents take effect (UTC). */
  effective: "30 November 2026",
  version: "1.2",
} as const;

export const isPlaceholder = (v: string) => /^\[.*\]$/.test(v);
