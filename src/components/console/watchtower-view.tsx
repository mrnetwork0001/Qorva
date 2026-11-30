"use client";

import React, { useCallback, useEffect, useState } from "react";
import { ShieldCheck } from "lucide-react";
import type { DualLaneAnchorAuditResult } from "../../lib/qore-sentinel-engine";
import { FleetTable } from "../fleet-table";
import { Button, Hex, Kicker, Panel, Pill, Spec } from "../ui";
import { fmt, useOverview } from "../use-network";

const CHECK_LABELS: Record<string, string> = {
  rollupLayerBinding: "Rollup ↔ layer binding",
  batchStateRoot: "Batch state root",
  anchorOnChain: "Anchor stored in x/multilayer",
  creatorAuthority: "Signed by rollup creator",
  pqcSignature: "ML-DSA-87 signature",
  chainBinding: "Bound to qorechain-diana",
};

export function WatchtowerView({ initialRollup, onReplay }: { initialRollup?: string; onReplay: (id: string) => void }) {
  const { data, error, loading, reload } = useOverview();
  const [audit, setAudit] = useState<DualLaneAnchorAuditResult | null>(null);
  const [auditing, setAuditing] = useState<string | null>(null);
  const [auditError, setAuditError] = useState<string | null>(null);

  const runAudit = useCallback(async (rollupId: string) => {
    setAuditing(rollupId);
    setAuditError(null);
    try {
      const res = await fetch("/api/sentinel", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "verify-batch", rollupId }),
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error);
      setAudit(json.data);
    } catch (err) {
      setAuditError(err instanceof Error ? err.message : String(err));
    } finally {
      setAuditing(null);
    }
  }, []);

  useEffect(() => {
    if (initialRollup) runAudit(initialRollup);
  }, [initialRollup, runAudit]);

  const native = audit?.nativeReceiptVerification;
  const evm = audit?.solidityPrecompileExecution;
  const lanesAgree = native && evm ? native.valid === evm.onChainMlDsa87Valid : null;

  return (
    <div className="space-y-6">
      <div className="max-w-3xl">
        <Kicker index="W">Watchtower</Kicker>
        <h1 className="display-m mt-3">
          Two lanes, one verdict.{" "}
          <span className="text-fg-faint">Native receipt and EVM precompile must agree.</span>
        </h1>
        <p className="mt-4 text-[14.5px] leading-relaxed text-fg-muted">
          Audit the latest batch of any rollup. Lane A rebuilds the settlement receipt from x/rdk and x/multilayer.
          Lane B runs <span className="font-mono text-[13px]">QorvaAnchorVerifier.sol</span> inside the testnet EVM,
          calling 0x0A02 for the creator&apos;s key and 0x0A01 for the ML-DSA-87 signature.
        </p>
      </div>

      {(auditing || audit || auditError) && (
        <Panel
          kicker={audit ? `${audit.rollupId} · batch #${audit.batchIndex}` : auditing ? `${auditing}` : "audit"}
          title="Dual-lane audit"
          actions={
            auditing ? (
              <Pill tone="checking" live>
                Auditing
              </Pill>
            ) : audit ? (
              <Pill tone={audit.verified ? "ok" : "bad"}>{audit.verified ? "Anchor verified" : "Not anchored"}</Pill>
            ) : null
          }
        >
          {auditError && <p className="text-[13px] text-bad">{auditError}</p>}
          {auditing && !audit && <p className="text-[13px] text-fg-faint">Reading receipt, running the verifier on EVM 9800…</p>}
          {audit && (
            <div className="grid gap-8 lg:grid-cols-3">
              <div>
                <div className="kicker mb-2">Lane A · native receipt</div>
                {native ? (
                  <>
                    {Object.entries(native.checks).map(([k, v]) => (
                      <Spec key={k} label={CHECK_LABELS[k] ?? k}>
                        <Pill tone={v ? "ok" : "bad"}>{v ? "pass" : "fail"}</Pill>
                      </Spec>
                    ))}
                    <Spec label="Sign bytes">{native.signBytesVersion}</Spec>
                    <Spec label="Signature">{fmt(native.pqcSignatureBytes)} B</Spec>
                  </>
                ) : (
                  <p className="text-[13px] text-fg-faint">No receipt: the batch has no anchor in x/multilayer.</p>
                )}
              </div>
              <div>
                <div className="kicker mb-2">Lane B · EVM 9800</div>
                {evm && (
                  <>
                    <Spec label="0x0A02 key registered">
                      <Pill tone={evm.creatorPqcRegistered ? "ok" : "bad"}>{evm.creatorPqcRegistered ? "yes" : "no"}</Pill>
                    </Spec>
                    <Spec label="Algorithm">{evm.creatorAlgorithmId === 1 ? "ML-DSA-87" : evm.creatorAlgorithmId || "—"}</Spec>
                    <Spec label="Public key">{fmt(evm.creatorPubkeyBytes)} B</Spec>
                    <Spec label="0x0A01 verdict">
                      <Pill tone={evm.onChainMlDsa87Valid ? "ok" : "bad"}>{evm.onChainMlDsa87Valid ? "valid" : "invalid"}</Pill>
                    </Spec>
                    <Spec label="PRISM epoch · block">
                      {evm.prismEpoch} · {fmt(evm.prismBlockTimeMs)} ms
                    </Spec>
                  </>
                )}
                {!evm && <p className="text-[13px] text-fg-faint">—</p>}
              </div>
              <div>
                <div className="kicker mb-2">Verdict</div>
                <Spec label="Lanes agree">
                  {lanesAgree === null ? "—" : <Pill tone={lanesAgree ? "ok" : "bad"}>{lanesAgree ? "yes" : "no"}</Pill>}
                </Spec>
                <Spec label="Health">{audit.health.status}</Spec>
                <Spec label="Batch age">{audit.health.batchAgeBlocks !== undefined ? `${fmt(audit.health.batchAgeBlocks)} blk` : "—"}</Spec>
                <Spec label="Challenge window">{audit.health.challengeWindowOpen ? "open" : "closed"}</Spec>
                <div className="mt-4">
                  <div className="kicker">State root</div>
                  <div className="mt-1">
                    <Hex value={audit.batch.stateRoot} head={16} tail={10} />
                  </div>
                </div>
                {audit.unanchoredAlert && (
                  <div className="mt-4 rounded-md border border-bad/30 bg-bad-soft p-3">
                    <div className="kicker text-bad">QoreSeal alert</div>
                    <p className="mt-1 break-all font-mono text-[11px] text-fg-muted">{audit.unanchoredAlert.qoreSealAlertEnvelope}</p>
                  </div>
                )}
                <div className="mt-5 flex gap-2">
                  <Button size="sm" variant="secondary" onClick={() => onReplay(audit.rollupId)}>
                    Replay this rollup
                  </Button>
                </div>
              </div>
            </div>
          )}
        </Panel>
      )}

      <FleetTable overview={data} loading={loading} error={error} onReload={reload} onAudit={runAudit} pageSize={10} />
      <p className="flex items-center gap-2 text-[12px] text-fg-faint">
        <ShieldCheck className="h-3.5 w-3.5" /> Audits run live against the testnet; nothing is cached or precomputed.
      </p>
    </div>
  );
}
