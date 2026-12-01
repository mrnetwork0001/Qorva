# Qorva — on-chain evidence (QoreChain testnet `qorechain-diana`)

Generated 2026-12-01T21:50:14.779Z at chain height 11110388 by `npm run qorva:evidence`. Every hash below comes from Qorva's sequencer log and was re-read from the chain when this file was generated; rows say `pending — not yet run` where no transaction exists yet. Explorer: https://explore.qore.network/tx/<hash>?network=testnet.

Rollup: `qorva-l2` — active, qledger-v1, sequencing based, creator `qor1f0fwer29dy4naxpe88xpannuzfxe0hkzan5tdg`.

## 1. ML-DSA-signed batches

Batches submitted with the rollup creator's **ML-DSA-87** anchor signature (`submitBatch`, `anchor: "require"`), every transaction signed hybrid (secp256k1 + ML-DSA-87).

| Step | Tx hash | Block | On chain | Detail |
|---|---|---|---|---|
| Batch 0: 5 entries, anchored with ML-DSA-87 | [`5FFEAC8521…0CEEAD`](https://explore.qore.network/tx/5FFEAC8521852639637212EFEF3CA704879C7A5522120C9F19E146FCA80CEEAD?network=testnet) | 11040338 | ✓ code 0 | batch 0, stateRoot `060c575156d29495…`, withdrawals 2 |

| Batch | Status on chain | State root |
|---|---|---|
| 0 | finalized | `060c575156d29495…` |

L2 transactions inside those batches, each signed with **ML-DSA-44** and posted to the inbox (`postRollupData`):

| Step | Tx hash | Block | On chain | Detail |
|---|---|---|---|---|
| L2 A → B: 0.5 QOR (ML-DSA-44, nonce 0) | [`29335D4390…5C8F65`](https://explore.qore.network/tx/29335D4390273F57E28AA5B0BC49F0A4AE3759BA9894659ED05A8073BB5C8F65?network=testnet) | 11040329 | ✓ code 0 | nonce 0, bytes 3783 |
| L2 A withdraws 0.3 QOR to qor1f0fwer29… (nonce 1) | [`6B26D177D7…4A05B2`](https://explore.qore.network/tx/6B26D177D77BA44EF662BB20339F173791C5F66C7BB8F24B413CC8856E4A05B2?network=testnet) | 11040331 | ✓ code 0 | nonce 1, bytes 3794 |
| L2 B withdraws 0.2 QOR to qor1f0fwer29… (nonce 0) | [`48FA170844…9846CC`](https://explore.qore.network/tx/48FA170844E4FB2B234727179F99DCCD7584E945FD8C288F58221047909846CC?network=testnet) | 11040334 | ✓ code 0 | nonce 0, bytes 3794 |
| Drill: L2 B → A: 0.1 QOR (ML-DSA-44, nonce 1) | [`B12FF84DFA…1C8274`](https://explore.qore.network/tx/B12FF84DFA5AAED052E8C021817EC81CE00A929F7F2CA16DE35E8181531C8274?network=testnet) | 11110352 | ✓ code 0 | nonce 1 |

## 2. Withdrawal

An L2 withdrawal request (ML-DSA-44) settles in a batch's withdrawals root; after the challenge window it is paid on L1 with `executeWithdrawal` and a Merkle proof.

**Requests (L2 → inbox)**

| Step | Tx hash | Block | On chain | Detail |
|---|---|---|---|---|
| L2 A withdraws 0.3 QOR to qor1f0fwer29… (nonce 1) | [`6B26D177D7…4A05B2`](https://explore.qore.network/tx/6B26D177D77BA44EF662BB20339F173791C5F66C7BB8F24B413CC8856E4A05B2?network=testnet) | 11040331 | ✓ code 0 | nonce 1 |
| L2 B withdraws 0.2 QOR to qor1f0fwer29… (nonce 0) | [`48FA170844…9846CC`](https://explore.qore.network/tx/48FA170844E4FB2B234727179F99DCCD7584E945FD8C288F58221047909846CC?network=testnet) | 11040334 | ✓ code 0 | nonce 0 |

**Payouts on L1 (`executeWithdrawal`)**

| Step | Tx hash | Block | On chain | Detail |
|---|---|---|---|---|
| Withdrawal #0 of batch 0: 0.3 QOR paid on L1 | [`C8A55DEDA0…E047A3`](https://explore.qore.network/tx/C8A55DEDA04E5A9B85EB2F52E63ABB2F7277D5F52F7FA0042E468BA5F0E047A3?network=testnet) | 11042817 | ✓ code 0 | batchIndex 0, proofHashes 1 |
| Withdrawal #1 of batch 0: 0.2 QOR paid on L1 | [`BB27E4D115…3DD7B8`](https://explore.qore.network/tx/BB27E4D1158350C2CFABC03D8BA08FB85C92AC8295E8B4E64190F2828A3DD7B8?network=testnet) | 11042819 | ✓ code 0 | batchIndex 0, proofHashes 1 |

## 3. Verified settlement receipt

Built with `buildSettlementReceipt` and verified live with `verifySettlementReceipt(receipt, { client })` (every field re-read from the chain; only this mode can be valid). The same receipt with one hex digit of the root changed must fail.

**Batch 0** — ✓ VALID (mode `chain`), ML-DSA-87 signature by `qor1f0fwer29dy4naxpe88xpannuzfxe0hkzan5tdg`, anchored at main-chain height 11040338; root `060c575156d29495431d110930b499f7ef820a87992adee13638c60eb4e93b35`. Forged copy: ✓ rejected.

| Check | Result |
|---|---|
| rollupLayerBinding | ✓ |
| batchStateRoot | ✓ |
| anchorOnChain | ✓ |
| creatorAuthority | ✓ |
| pqcSignature | ✓ |
| chainBinding | ✓ |

## 4. Watchtower challenge

A deliberate **fault-injection drill**: the operator submits one batch whose state root has one byte flipped (unanchored). Qorva's watchtower — a second account — rebuilds the parent ledger and inbox range from the chain alone, checks the proof with `checkQledgerFraud`, then sends `challengeBatch`. The chain re-executes, removes the batch, rolls the inbox back and slashes the submitter bond (50% burned, 50% to the challenger).

**Fault injection (operator)**

| Step | Tx hash | Block | On chain | Detail |
|---|---|---|---|---|
| FAULT-INJECTION DRILL — batch 1 submitted with a deliberately WRONG state root (1 byte flipped, unanchored) | [`38B31AEF9F…7DF1DD`](https://explore.qore.network/tx/38B31AEF9F2348C40E21ADC1C4039DEAE47D7B0E3F57A58EC75C8AF7257DF1DD?network=testnet) | 11110356 | ✓ code 0 | batchIndex 1, wrongStateRoot `4aec3939f4fa1561…`, honestStateRoot `4aec3939f4fa1561…` |

**Challenge (watchtower)**

_pending — not yet run_

`rdk_fraud_upheld` events the chain emitted for this rollup (read from the tx index):

| Tx | Block | Batch | Challenger | Slashed | Reward | Burned |
|---|---|---|---|---|---|---|
| [`6B8154A4D2…7EC954`](https://explore.qore.network/tx/6B8154A4D27E7FEAB0D73DBC6BE525B81110BBD45D76F57C6BC51AE86C7EC954?network=testnet) | 11110357 | 1 | `qor1ua2dl0nuf3qxr5yfhr3x9ah5cdh9vw7qczvdj5` | 1000000000uqor | 500000000uqor | 500000000uqor |

## 5. ML-KEM data protection

ML-KEM-1024 encapsulation keys published in the chain's KEM registry (`registerKemKey`); a batch manifest sealed to the registered keys (`sealEnvelope`) and posted to the rollup inbox (`postRollupData`; qledger-v1 executes it as a no-op entry). The read-back fetches the post from the chain and opens it with a recipient's key; a fresh key must fail.

**Key registration**

| Step | Tx hash | Block | On chain | Detail |
|---|---|---|---|---|
| Register operator's ML-KEM-1024 encapsulation key (fingerprint ad2145da0734581c…) | [`3A44A27D40…752360`](https://explore.qore.network/tx/3A44A27D4023CA5A501D381DE20304BB2ABF409E761BB8D42BA2545B63752360?network=testnet) | 11042822 | ✓ code 0 | address `qor1f0fwer29dy4n…`, fingerprint `ad2145da0734581c…` |
| Register watchtower's ML-KEM-1024 encapsulation key (fingerprint bf998a6e575f6feb…) | [`053F1759B9…B125F3`](https://explore.qore.network/tx/053F1759B9A99EC40E74E3309F35CB61889D2C5836558119F20D887679B125F3?network=testnet) | 11042827 | ✓ code 0 | address `qor1vtsjg0qamfdh…`, fingerprint `bf998a6e575f6feb…` |

- operator `qor1f0fwer29dy4naxpe88xpannuzfxe0hkzan5tdg`: mlkem1024 key on chain since block 11042822 (local key fingerprint `ad2145da0734581c…`)
- watchtower `qor1vtsjg0qamfdhsutvh6saf9tt94nzp75xk0vh5m`: mlkem1024 key on chain since block 11042827 (local key fingerprint `bf998a6e575f6feb…`)

**Sealed posts**

| Step | Tx hash | Block | On chain | Detail |
|---|---|---|---|---|
| ML-KEM-1024 sealed batch manifest posted to qorva-l2 (2 recipients, 5571 bytes) | [`72CCE95F9C…D4EBE7`](https://explore.qore.network/tx/72CCE95F9C2CEDABE4171D569B2E91F93B8CB3761D2C692A6A52E58A87D4EBE7?network=testnet) | 11042830 | ✓ code 0 | bytes 5571, recipients 2, sequence 6, plaintextSha256 `a9d6d125dd2683c9…` |

**Read-back of the latest sealed post** — ✓

- Fetched 5571 bytes posted in 72CCE95F9C2CEDABE4171D569B2E91F93B8CB3761D2C692A6A52E58A87D4EBE7 (block 11042830); the chain's data hash matches.
- Envelope: epoch 0, 2 recipient entries: qor1f0fwer29dy4naxpe88xpannuzfxe0hkzan5tdg (key ad2145da0734…), qor1vtsjg0qamfdhsutvh6saf9tt94nzp75xk0vh5m (key bf998a6e575f…)
- Opened as qor1f0fwer29dy4naxpe88xpannuzfxe0hkzan5tdg with its ML-KEM-1024 secret: plaintext SHA-256 matches the one sealed.
- Opened as qor1vtsjg0qamfdhsutvh6saf9tt94nzp75xk0vh5m with its ML-KEM-1024 secret: plaintext SHA-256 matches the one sealed.
- Opened with a fresh, unregistered ML-KEM key: refused (as it must be).

## 6. PQC key registration (ML-DSA-87)

Each account's first hybrid transaction registers its ML-DSA-87 public key with a proof of possession (`MsgRegisterPQCKeyV2`). Found through the chain's `pqc_key_registered` event:

| Account | Address | Tx hash | Block | Algorithm on chain |
|---|---|---|---|---|
| operator | `qor1f0fwer29dy4naxpe88xpannuzfxe0hkzan5tdg` | [`1CB0E85FBE…57C0F4`](https://explore.qore.network/tx/1CB0E85FBE20F38BEAB6C6CE4B46C88F3227612BEC6A63DC28E9EA512557C0F4?network=testnet) | 11040292 | dilithium5 |
| watchtower | `qor1vtsjg0qamfdhsutvh6saf9tt94nzp75xk0vh5m` | [`5A1FFF766C…F011C3`](https://explore.qore.network/tx/5A1FFF766C61058635220650432042FD82F0232EF7885EEFC329198BA7F011C3?network=testnet) | 11042825 | dilithium5 |

## Addresses used

- Operator (rollup creator, sequencer, submitter): `qor1f0fwer29dy4naxpe88xpannuzfxe0hkzan5tdg`
- Watchtower (challenger, second account): `qor1vtsjg0qamfdhsutvh6saf9tt94nzp75xk0vh5m`
- Rollup: `qorva-l2`
- L2 account A (ML-DSA-44 account id): `0xde6bb8a9f5f2183e3bbd2fa1b18b51e244742e397f426a2acb002c6b61197f1b`
- L2 account B (ML-DSA-44 account id): `0x560f2d43b747766e210f73b1bc3f044df6d9d0ca486e5384a878e7b373a673fe`

Threat model: see [THREAT_MODEL.md](THREAT_MODEL.md).
