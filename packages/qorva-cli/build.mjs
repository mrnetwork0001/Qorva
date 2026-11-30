// Bundles the CLI and the repo's replay core (src/lib/replay-engine.ts) into one file.
// The replay engine is not copied: esbuild follows the import from src/cli.ts, so the
// CLI and the Qorva web app always run the same code. @qorechain/rdk stays external.
import { build } from "esbuild";
import { chmodSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(readFileSync(join(here, "package.json"), "utf8"));
const outfile = join(here, "dist", "cli.js");

await build({
  entryPoints: [join(here, "src", "cli.ts")],
  outfile,
  bundle: true,
  platform: "node",
  target: "node20",
  format: "esm",
  external: ["@qorechain/rdk"],
  banner: { js: "#!/usr/bin/env node" },
  define: { __QORVA_VERSION__: JSON.stringify(pkg.version) },
  legalComments: "none",
  logLevel: "warning",
});
chmodSync(outfile, 0o755);
console.log(`built ${outfile} (qorva ${pkg.version})`);
