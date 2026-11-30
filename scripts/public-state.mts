/**
 * npm run qorva:public-state
 *
 * Writes .qorva/testnet-<rollup>.public.json: qorva-l2's state with every secret (the L2 account
 * seeds and the ML-KEM-1024 seeds) replaced by the public value derived from it. Copy that file,
 * never the full one, to a public deployment: the site shows qorva-l2 from it and cannot sign.
 */
import * as lib from "../src/lib/testnet-sequencer";

const { file, removed } = lib.writePublicState();
console.log(`wrote ${file}`);
console.log(`removed: ${removed.join(", ") || "nothing"}`);
