import type { Config } from "tailwindcss";

const v = (name: string) => `var(--${name})`;
// Channel tokens ("250 250 250") so opacity modifiers like bg-fg/80 work.
const c = (name: string) => `rgb(var(--${name}) / <alpha-value>)`;

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        paper: { DEFAULT: c("paper"), 2: c("paper-2") },
        surface: { DEFAULT: c("surface"), muted: c("surface-muted") },
        fg: {
          DEFAULT: c("fg"),
          muted: c("fg-muted"),
          faint: c("fg-faint"),
          dim: v("fg-dim"),
        },
        line: { DEFAULT: v("line"), strong: v("line-strong"), bold: v("line-bold") },
        ok: { DEFAULT: c("ok"), soft: v("ok-soft") },
        warn: { DEFAULT: c("warn"), soft: v("warn-soft") },
        bad: { DEFAULT: c("bad"), soft: v("bad-soft") },
        sim: { DEFAULT: c("sim"), soft: v("sim-soft") },
      },
      fontFamily: {
        sans: ["var(--font-sans)", "ui-sans-serif", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "SFMono-Regular", "monospace"],
      },
      boxShadow: {
        "elev-2": v("elev-2"),
        "elev-3": v("elev-3"),
      },
      transitionTimingFunction: {
        thread: v("ease-thread"),
      },
      maxWidth: {
        // Half the side margin of a 1240px column at any viewport: width = vw - (vw - 1240) / 2
        page: "calc(50vw + 620px)",
      },
    },
  },
  plugins: [],
};
export default config;
