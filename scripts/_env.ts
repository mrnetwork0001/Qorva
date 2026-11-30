/**
 * Load .env.local into process.env for the Qorva scripts (tsx runs outside Next,
 * which would otherwise load it). Existing process.env values win. Read-only:
 * never writes the file and never prints a value.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

export const ENV_FILE = path.join(process.cwd(), ".env.local");

export function loadEnvLocal(): string[] {
  if (!existsSync(ENV_FILE)) return [];
  const loaded: string[] = [];
  for (const line of readFileSync(ENV_FILE, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    const [, k, raw] = m;
    if (process.env[k] !== undefined) continue;
    process.env[k] = raw.replace(/^["']|["']$/g, "");
    loaded.push(k);
  }
  return loaded;
}
