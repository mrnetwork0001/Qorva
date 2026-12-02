import { describe, expect, it } from "vitest";
import { anchorSignBytesV1 as rdkV1, anchorSignBytesV2 as rdkV2 } from "@qorechain/rdk";
import { anchorSignBytesV1, anchorSignBytesV2, verifyAnchorSignature } from "../src/lib/receipt-browser-verify";
import receipt from "./fixtures/receipt-setoff-1-113.json";
import key from "./fixtures/creator-key-setoff-1.json";

const r = receipt as unknown as Parameters<typeof verifyAnchorSignature>[0] & { chainId: string };
const publicKey = Uint8Array.from(Buffer.from(key.publicKeyBase64, "base64"));
const flip = (h: string) => h.slice(0, -1) + (h.endsWith("0") ? "1" : "0");

describe("browser receipt verification (@qorechain/pqc)", () => {
  it("builds the same signed bytes as the RDK, byte for byte", () => {
    const input = { chainId: r.chainId, layerId: r.layerId, layerHeight: Number(r.layerHeight), stateRoot: r.stateRoot, validatorSetHash: r.validatorSetHash, transactionCount: Number(r.transactionCount ?? 0), compressedStateProof: r.compressedStateProof ?? "" };
    expect(Buffer.from(anchorSignBytesV2(r)).toString("hex")).toBe(Buffer.from(rdkV2(input)).toString("hex"));
    expect(Buffer.from(anchorSignBytesV1(r)).toString("hex")).toBe(Buffer.from(rdkV1(input)).toString("hex"));
  });

  it("verifies setoff-1 batch 113's ML-DSA-87 anchor signature against the creator's on-chain key", () => {
    expect(publicKey.length).toBe(2592);
    expect(verifyAnchorSignature(r, publicKey)).toEqual({ ok: true, version: "v2" });
  });

  it("rejects the receipt with one hex digit of the state root changed", () => {
    expect(verifyAnchorSignature({ ...r, stateRoot: flip(r.stateRoot) }, publicKey).ok).toBe(false);
  });

  it("rejects a signature that is not hex, and a wrong key", () => {
    expect(verifyAnchorSignature({ ...r, pqcSignature: "zz" }, publicKey)).toEqual({ ok: false, version: null });
    expect(verifyAnchorSignature(r, new Uint8Array(2592)).ok).toBe(false);
  });
});
