# Qorva — on-chain evidence (QoreChain testnet `qorechain-diana`)

Generated 2026-11-30T16:04:19.522Z at chain height 11037040 by `npm run qorva:evidence`. Every hash below comes from Qorva's sequencer log and was re-read from the chain when this file was generated; rows say `pending — not yet run` where no transaction exists yet. Explorer: https://dashboard.qorechain.io/explorer/tx/<hash>.

Rollup: `qorva-l2` — not created yet.

## 1. ML-DSA-signed batches

Batches submitted with the rollup creator's **ML-DSA-87** anchor signature (`submitBatch`, `anchor: "require"`), every transaction signed hybrid (secp256k1 + ML-DSA-87).

_pending — not yet run_

L2 transactions inside those batches, each signed with **ML-DSA-44** and posted to the inbox (`postRollupData`):

_pending — not yet run_

## 2. Withdrawal

An L2 withdrawal request (ML-DSA-44) settles in a batch's withdrawals root; after the challenge window it is paid on L1 with `executeWithdrawal` and a Merkle proof.

**Requests (L2 → inbox)**

_pending — not yet run_

**Payouts on L1 (`executeWithdrawal`)**

_pending — not yet run_

## 3. Verified settlement receipt

Built with `buildSettlementReceipt` and verified live with `verifySettlementReceipt(receipt, { client })` (every field re-read from the chain; only this mode can be valid). The same receipt with one hex digit of the root changed must fail.

_pending — not yet run_

## 4. Watchtower challenge

A deliberate **fault-injection drill**: the operator submits one batch whose state root has one byte flipped (unanchored). Qorva's watchtower — a second account — rebuilds the parent ledger and inbox range from the chain alone, checks the proof with `checkQledgerFraud`, then sends `challengeBatch`. The chain re-executes, removes the batch, rolls the inbox back and slashes the submitter bond (50% burned, 50% to the challenger).

**Fault injection (operator)**

_pending — not yet run_

**Challenge (watchtower)**

_pending — not yet run_

## 5. ML-KEM data protection

ML-KEM-1024 encapsulation keys published in the chain's KEM registry (`registerKemKey`); a batch manifest sealed to the registered keys (`sealEnvelope`) and posted to the rollup inbox (`postRollupData`; qledger-v1 executes it as a no-op entry). The read-back fetches the post from the chain and opens it with a recipient's key; a fresh key must fail.

**Key registration**

_pending — not yet run_


**Sealed posts**

_pending — not yet run_

## 6. PQC key registration (ML-DSA-87)

Each account's first hybrid transaction registers its ML-DSA-87 public key with a proof of possession (`MsgRegisterPQCKeyV2`). Found through the chain's `pqc_key_registered` event:

_pending — not yet run_

## Addresses used

- Operator (rollup creator, sequencer, submitter): not configured
- Watchtower (challenger, second account): not configured
- Rollup: `qorva-l2`
- L2 account A (ML-DSA-44 account id): `0xde6bb8a9f5f2183e3bbd2fa1b18b51e244742e397f426a2acb002c6b61197f1b`
- L2 account B (ML-DSA-44 account id): `0x560f2d43b747766e210f73b1bc3f044df6d9d0ca486e5384a878e7b373a673fe`

Threat model: see [THREAT_MODEL.md](THREAT_MODEL.md).
