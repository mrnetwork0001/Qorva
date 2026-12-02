import { describe, expect, it } from "vitest";
import { plainChainError } from "../src/lib/chain-errors";

describe("plainChainError", () => {
  it("names an unknown rollup", () => {
    const r = plainChainError(new Error("REST GET /qorechain/rdk/v1/rollup/nope-x failed: 404 Not Found"));
    expect(r).toEqual({ message: 'No rollup "nope-x" is registered on QoreChain testnet.', notFound: true });
  });
  it("explains a missing batch", () => {
    const r = plainChainError(new Error("REST GET /qorechain/rdk/v1/batch/qorva-l2/99 failed: 404 Not Found"));
    expect(r.notFound).toBe(true);
    expect(r.message).toBe("qorva-l2 has no batch #99 on chain: it was never settled, or an upheld fraud proof removed it.");
  });
  it("passes other errors through unchanged", () => {
    expect(plainChainError(new Error("fetch failed"))).toEqual({ message: "fetch failed", notFound: false });
    expect(plainChainError("plain string")).toEqual({ message: "plain string", notFound: false });
  });
});
