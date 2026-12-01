// Fetches the signed memos the film quotes from the live API into data/memos.json (read-only).
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./env-lite.mjs";
const ids = { memo: ["Py5ehwTL", "FKLfi2qT", "sEDw0qBk"], work: ["4SpzhW8i", "cez-LgYY", "pqnUapI_", "rxbIw6al"] };
const out = { readAt: new Date().toISOString() };
for (const [kind, list] of Object.entries(ids)) for (const id of list) {
  const r = await fetch(`https://truvian.xyz/api/${kind}/${id}`);
  out[id] = await r.json();
}
writeFileSync(join(ROOT, "data/memos.json"), JSON.stringify(out, null, 1));
console.log("wrote data/memos.json");
