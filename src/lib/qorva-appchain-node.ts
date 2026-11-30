import {
  QledgerLedger,
  QledgerPartialTree,
  qledgerKeypairFromSeed,
  signQledgerTx,
  verifyQledgerTx,
  encodeQledgerTx,
  encodeQledgerDeposit,
  executeQledger,
  qledgerWithdrawalProof,
  inboxAccumulate,
  inboxRangeHash,
  postedDataHash,
  anchorSignBytesForBatch,
  generatePqcKeypair,
  pqcSign,
  pqcVerify as localPqcVerify,
  bytesToHex,
  hexToBytes,
  uqorToQor,
  EMPTY_INBOX_ACC,
  type QledgerEntry,
  type QledgerWithdrawal,
} from "@qorechain/rdk";
import {
  generateSealKeys,
  recipientOf,
  seal,
  open,
  envelopeToText,
} from "@qorechain/qoreseal";
import type { Hex } from "viem";
import { executeSolidityVerifierOnTestnet } from "./qore-sentinel-engine";

export interface QorvaL2AccountRecord {
  accountIdHex: string;
  label: string;
  role: "treasury" | "dapp-router" | "ai-agent" | "escrow" | "developer";
  mldsa44PubkeyHex: string;
  mldsa44PubkeyPreview: string;
  balanceUqor: string;
  balanceQor: string;
  nonce: number;
  createdAt: string;
}

export interface QorvaL2TransactionRecord {
  txHash: string;
  kind: "DEPOSIT" | "L2_TRANSFER" | "L2_WITHDRAWAL";
  fromAccountIdHex: string;
  fromLabel: string;
  toAccountIdHex?: string;
  toLabel?: string;
  recipientBech32?: string;
  amountUqor: string;
  amountQor: string;
  nonce: number;
  scheme: "ML-DSA-44 (FIPS-204)" | "L1_INBOX_BRIDGE";
  signatureBytes: number;
  signatureVerified: boolean;
  memo: string;
  qoreSealEnvelope?: string;
  dappId?: string;
  status: "MEMPOOL" | "ANCHORED";
  batchIndex?: number;
  timestamp: string;
}

export interface QorvaL2BatchRecord {
  batchIndex: number;
  prevStateRootHex: string;
  stateRootHex: string;
  withdrawalsRootHex: string;
  dataHashHex: string;
  inboxStart: number;
  inboxEnd: number;
  txCount: number;
  txHashes: string[];
  withdrawals: Array<{
    index: number;
    recipient: string;
    amountUqor: string;
    merkleProofHex: string[];
  }>;
  pqcAnchor: {
    algorithm: "ML-DSA-87 (FIPS-204 Level 5)";
    canonicalSignBytesHex: string;
    signaturePreviewHex: string;
    signatureBytes: number;
    localVerified: boolean;
    /** True only when QoreChain's 0x0A01 precompile actually returned valid for this batch. */
    onChain0x0A01Verified: boolean;
    /** What really happened when we asked the testnet EVM. */
    onChainStatus: "verified" | "rejected" | "unreachable" | "not-checked";
    onChainError?: string;
    onChainCheckedAt?: string;
    prismEpoch: number;
    prismBlockTimeMs: number;
  };
  anchoredAt: string;
}

export interface QorvaEcosystemDapp {
  dappId: string;
  name: string;
  category: "DeFi / Dark-Pool" | "AI Agents" | "Enterprise Escrow";
  accountIdHex: string;
  description: string;
  pqcPrimitives: string[];
  txCount: number;
  volumeUqor: string;
}

export interface QorvaMerkleWitnessResult {
  rollupId: string;
  stateRootHex: string;
  accountIdHex: string;
  label: string;
  balanceUqor: string;
  balanceQor: string;
  nonce: number;
  treeDepth: 256;
  bitmapHex: string;
  nonEmptySiblingsCount: number;
  siblingsHex: string[];
  partialTreeReconstructedRootHex: string;
  cryptographicProofValid: boolean;
}

interface InternalAccountSecret {
  label: string;
  role: QorvaL2AccountRecord["role"];
  accountId: Uint8Array;
  accountIdHex: string;
  publicKey: Uint8Array;
  secretKey: Uint8Array;
  createdAt: string;
}

interface PendingEntryItem {
  txRecord: QorvaL2TransactionRecord;
  entry: QledgerEntry;
}

export class QorvaAppChainNode {
  readonly rollupId = "qorva-l2";
  readonly chainId = "qorechain-diana";
  readonly evmChainId = 9800;
  readonly executionVm = "qledger-v1";
  readonly sequencing = "based";

  private ledger: QledgerLedger;
  private sequencerPqcKey = generatePqcKeypair();
  private sequencerSealKey = generateSealKeys();
  private accountsMap = new Map<string, InternalAccountSecret>();
  private pendingMempool: PendingEntryItem[] = [];
  private batches: QorvaL2BatchRecord[] = [];
  private txHistory: QorvaL2TransactionRecord[] = [];
  private dapps: QorvaEcosystemDapp[] = [];
  private inboxSequence = 0;
  private inboxAccumulator: Uint8Array = EMPTY_INBOX_ACC;
  private currentL1Height = 10815600;
  private nextSeedByte = 0x51;

  constructor() {
    this.ledger = new QledgerLedger();
    this.bootstrapGenesisAndEcosystem();
  }

  private registerInternalAccount(
    seedByte: number,
    label: string,
    role: QorvaL2AccountRecord["role"]
  ): InternalAccountSecret {
    const seed = new Uint8Array(32).fill(seedByte);
    const kp = qledgerKeypairFromSeed(seed);
    const accountIdHex = `0x${bytesToHex(kp.accountId)}`;
    const record: InternalAccountSecret = {
      label,
      role,
      accountId: kp.accountId,
      accountIdHex,
      publicKey: kp.publicKey,
      secretKey: kp.secretKey,
      createdAt: new Date().toISOString(),
    };
    this.accountsMap.set(accountIdHex.toLowerCase(), record);
    return record;
  }

  private bootstrapGenesisAndEcosystem() {
    const treasury = this.registerInternalAccount(
      0x11,
      "Qorva Treasury & Liquidity Vault",
      "treasury"
    );
    const darkpool = this.registerInternalAccount(
      0x22,
      "DarkPool OTC Router dApp",
      "dapp-router"
    );
    const aiAgent = this.registerInternalAccount(
      0x33,
      "Autonomous AI Arbitrage Agent",
      "ai-agent"
    );
    const escrow = this.registerInternalAccount(
      0x44,
      "Confidential B2B Escrow Vault",
      "escrow"
    );

    this.dapps = [
      {
        dappId: "darkpool-rfq",
        name: "Qorva DarkPool OTC DEX",
        category: "DeFi / Dark-Pool",
        accountIdHex: darkpool.accountIdHex,
        description:
          "MEV-resistant institutional dark-pool running on Qorva L2. Orderflow intents are encrypted via QoreSeal (ML-KEM-1024 + X25519) and settled with ML-DSA-44 signatures.",
        pqcPrimitives: ["ML-DSA-44 L2 Settlement", "QoreSeal ML-KEM-1024 Intent", "ML-DSA-87 L1 Anchor"],
        txCount: 2,
        volumeUqor: "145000000",
      },
      {
        dappId: "ai-agent-stream",
        name: "QCAI Autonomous Compute Stream",
        category: "AI Agents",
        accountIdHex: aiAgent.accountIdHex,
        description:
          "High-frequency post-quantum micropayment & inference settlement lane for autonomous AI agents, anchored to QoreChain PRISM RL consensus epochs.",
        pqcPrimitives: ["ML-DSA-44 Micropayments", "0x0C01 PRISM Epoch Gating", "256-Depth Merkle Witness"],
        txCount: 2,
        volumeUqor: "97000000",
      },
      {
        dappId: "sealed-procurement",
        name: "QoreSeal B2B Procurement Escrow",
        category: "Enterprise Escrow",
        accountIdHex: escrow.accountIdHex,
        description:
          "Post-quantum invoice factoring and milestone escrow on Qorva L2 with SHAKE-256 v2 L2→L1 Merkle withdrawal proofs verifiable on QoreChain EVM & Native lanes.",
        pqcPrimitives: ["QoreSeal Multi-Recipient Invoice", "SHAKE-256 Withdrawal Merkle Tree", "0x0A01 EVM Verifier"],
        txCount: 1,
        volumeUqor: "95000000",
      },
    ];

    // Queue Genesis Deposits (Batch #1)
    this.queueDepositInternal(treasury, 250_000_000n, "qor1yrnfky7jq8tp33ftr6qrh43jp3gsx7a6jy6stv", "Genesis L1->L2 Treasury Liquidity Bridge");
    this.queueDepositInternal(darkpool, 120_000_000n, "qor1yrnfky7jq8tp33ftr6qrh43jp3gsx7a6jy6stv", "Genesis L1->L2 DarkPool Router Liquidity");
    this.queueDepositInternal(aiAgent, 85_000_000n, "qor1n93a8mz6vdjhre7f8ehs2fdugxvqjpcu77k8zn", "Genesis L1->L2 AI Agent Operating Float");
    this.queueDepositInternal(escrow, 95_000_000n, "qor16qg03qnndz6zzgz02ezda5agyrjwcyh4m3eh77", "Genesis L1->L2 Enterprise Escrow Reserve");

    this.commitBatchSync();

    // Queue Initial Ecosystem dApp L2 Transfers & L2->L1 Withdrawal (Batch #2)
    this.queueTransferInternal({
      from: darkpool,
      to: aiAgent,
      amountUqor: 25_000_000n,
      memo: "DarkPool OTC RFQ #101 Settlement (25 QOR)",
      encryptWithQoreSeal: true,
      dappId: "darkpool-rfq",
    });
    this.queueTransferInternal({
      from: aiAgent,
      to: treasury,
      amountUqor: 12_000_000n,
      memo: "QCAI Compute Inference Batch #14 Settlement (12 QOR)",
      encryptWithQoreSeal: false,
      dappId: "ai-agent-stream",
    });
    this.queueWithdrawalInternal({
      from: escrow,
      recipientBech32: "qor1yrnfky7jq8tp33ftr6qrh43jp3gsx7a6jy6stv",
      amountUqor: 15_000_000n,
      memo: "Enterprise Milestone #1 L2->L1 Settlement Withdrawal (15 QOR)",
      dappId: "sealed-procurement",
    });

    this.commitBatchSync();
  }

  private getProjectedNonce(accountId: Uint8Array, accountIdHex: string): bigint {
    const baseNonce = this.ledger.get(accountId).nonce;
    const pendingFromAccount = this.pendingMempool.filter(
      (item) =>
        item.txRecord.kind !== "DEPOSIT" &&
        item.txRecord.fromAccountIdHex.toLowerCase() === accountIdHex.toLowerCase()
    ).length;
    return baseNonce + BigInt(pendingFromAccount);
  }

  private queueDepositInternal(
    target: InternalAccountSecret,
    amountUqor: bigint,
    depositorBech32: string,
    memo: string
  ): QorvaL2TransactionRecord {
    const payload = encodeQledgerDeposit(target.accountId, amountUqor);
    const dataHash = bytesToHex(postedDataHash(payload));
    const txRecord: QorvaL2TransactionRecord = {
      txHash: `0x${dataHash}`,
      kind: "DEPOSIT",
      fromAccountIdHex: depositorBech32,
      fromLabel: `L1 Bridge (${depositorBech32.slice(0, 10)}...)`,
      toAccountIdHex: target.accountIdHex,
      toLabel: target.label,
      amountUqor: amountUqor.toString(),
      amountQor: uqorToQor(amountUqor),
      nonce: 0,
      scheme: "L1_INBOX_BRIDGE",
      signatureBytes: 0,
      signatureVerified: true,
      memo,
      status: "MEMPOOL",
      timestamp: new Date().toISOString(),
    };
    this.pendingMempool.push({
      txRecord,
      entry: {
        height: BigInt(++this.currentL1Height),
        poster: `deposit:${depositorBech32}`,
        payload,
      },
    });
    return txRecord;
  }

  private queueTransferInternal(args: {
    from: InternalAccountSecret;
    to: InternalAccountSecret;
    amountUqor: bigint;
    memo: string;
    encryptWithQoreSeal?: boolean;
    dappId?: string;
  }): QorvaL2TransactionRecord {
    const nonce = this.getProjectedNonce(args.from.accountId, args.from.accountIdHex);
    const signedTx = signQledgerTx({
      chainId: this.chainId,
      rollupId: this.rollupId,
      secretKey: args.from.secretKey,
      publicKey: args.from.publicKey,
      nonce,
      amount: args.amountUqor,
      to: args.to.accountId,
    });
    const verified = verifyQledgerTx(signedTx, this.chainId, this.rollupId);
    const payload = encodeQledgerTx(signedTx);
    const txHash = `0x${bytesToHex(postedDataHash(payload))}`;

    let qoreSealEnvelope: string | undefined;
    if (args.encryptWithQoreSeal) {
      const env = seal({
        chainId: this.chainId,
        purpose: `qorva-l2-intent:${args.dappId ?? "transfer"}`,
        recipients: [recipientOf(this.sequencerSealKey)],
        plaintext: new TextEncoder().encode(
          JSON.stringify({
            from: args.from.accountIdHex,
            to: args.to.accountIdHex,
            amountUqor: args.amountUqor.toString(),
            memo: args.memo,
            nonce: Number(nonce),
          })
        ),
        mode: "hybrid",
      });
      qoreSealEnvelope = envelopeToText(env);
    }

    const txRecord: QorvaL2TransactionRecord = {
      txHash,
      kind: "L2_TRANSFER",
      fromAccountIdHex: args.from.accountIdHex,
      fromLabel: args.from.label,
      toAccountIdHex: args.to.accountIdHex,
      toLabel: args.to.label,
      amountUqor: args.amountUqor.toString(),
      amountQor: uqorToQor(args.amountUqor),
      nonce: Number(nonce),
      scheme: "ML-DSA-44 (FIPS-204)",
      signatureBytes: signedTx.signature.byteLength,
      signatureVerified: verified,
      memo: args.memo,
      qoreSealEnvelope: qoreSealEnvelope ? `${qoreSealEnvelope.slice(0, 96)}...` : undefined,
      dappId: args.dappId,
      status: "MEMPOOL",
      timestamp: new Date().toISOString(),
    };

    this.pendingMempool.push({
      txRecord,
      entry: {
        height: BigInt(++this.currentL1Height),
        poster: "qor1yrnfky7jq8tp33ftr6qrh43jp3gsx7a6jy6stv",
        payload,
      },
    });
    return txRecord;
  }

  private queueWithdrawalInternal(args: {
    from: InternalAccountSecret;
    recipientBech32: string;
    amountUqor: bigint;
    memo: string;
    dappId?: string;
  }): QorvaL2TransactionRecord {
    const nonce = this.getProjectedNonce(args.from.accountId, args.from.accountIdHex);
    const signedTx = signQledgerTx({
      chainId: this.chainId,
      rollupId: this.rollupId,
      secretKey: args.from.secretKey,
      publicKey: args.from.publicKey,
      nonce,
      amount: args.amountUqor,
      recipient: args.recipientBech32,
    });
    const verified = verifyQledgerTx(signedTx, this.chainId, this.rollupId);
    const payload = encodeQledgerTx(signedTx);
    const txHash = `0x${bytesToHex(postedDataHash(payload))}`;

    const txRecord: QorvaL2TransactionRecord = {
      txHash,
      kind: "L2_WITHDRAWAL",
      fromAccountIdHex: args.from.accountIdHex,
      fromLabel: args.from.label,
      recipientBech32: args.recipientBech32,
      amountUqor: args.amountUqor.toString(),
      amountQor: uqorToQor(args.amountUqor),
      nonce: Number(nonce),
      scheme: "ML-DSA-44 (FIPS-204)",
      signatureBytes: signedTx.signature.byteLength,
      signatureVerified: verified,
      memo: args.memo,
      dappId: args.dappId,
      status: "MEMPOOL",
      timestamp: new Date().toISOString(),
    };

    this.pendingMempool.push({
      txRecord,
      entry: {
        height: BigInt(++this.currentL1Height),
        poster: "qor1yrnfky7jq8tp33ftr6qrh43jp3gsx7a6jy6stv",
        payload,
      },
    });
    return txRecord;
  }

  private commitBatchSync(): QorvaL2BatchRecord {
    if (this.pendingMempool.length === 0) {
      throw new Error("Qorva L2 Mempool is empty — submit an L2 transfer, deposit, or withdrawal first.");
    }

    const batchIndex = this.batches.length + 1;
    const prevStateRoot = this.ledger.root();
    const inboxStart = this.inboxSequence;
    const accFrom = this.inboxAccumulator;

    const entries: QledgerEntry[] = [];
    const txHashes: string[] = [];

    let acc: Uint8Array = accFrom;
    for (const item of this.pendingMempool) {
      this.inboxSequence += 1;
      acc = inboxAccumulate({
        chainId: this.chainId,
        rollupId: this.rollupId,
        prevAcc: acc,
        sequence: BigInt(this.inboxSequence),
        height: item.entry.height,
        poster: item.entry.poster,
        dataHash: postedDataHash(item.entry.payload),
      });
      entries.push(item.entry);
      item.txRecord.status = "ANCHORED";
      item.txRecord.batchIndex = batchIndex;
      txHashes.push(item.txRecord.txHash);
      this.txHistory.unshift(item.txRecord);
    }

    const inboxEnd = this.inboxSequence;
    this.inboxAccumulator = acc;
    this.pendingMempool = [];

    const rangeHash = inboxRangeHash({
      chainId: this.chainId,
      rollupId: this.rollupId,
      from: BigInt(inboxStart),
      to: BigInt(inboxEnd),
      accFrom,
      accTo: acc,
    });

    const result = executeQledger(
      { chainId: this.chainId, rollupId: this.rollupId },
      this.ledger,
      entries
    );

    const anchorBytes = anchorSignBytesForBatch({
      chainId: this.chainId,
      layerId: this.rollupId,
      batchIndex,
      stateRoot: result.stateRoot,
      txCount: entries.length,
    });
    const anchorSig = pqcSign(this.sequencerPqcKey.secretKey, anchorBytes);
    const localValid = localPqcVerify(this.sequencerPqcKey.publicKey, anchorBytes, anchorSig);

    const withdrawalsFormatted = result.withdrawals.map((w: QledgerWithdrawal, idx: number) => {
      const siblings = qledgerWithdrawalProof(
        this.chainId,
        this.rollupId,
        result.withdrawals,
        idx
      );
      return {
        index: Number(w.index),
        recipient: w.recipient,
        amountUqor: w.amount.toString(),
        merkleProofHex: siblings.map((s) => `0x${bytesToHex(s)}`),
      };
    });

    const batchRecord: QorvaL2BatchRecord = {
      batchIndex,
      prevStateRootHex: `0x${bytesToHex(prevStateRoot)}`,
      stateRootHex: `0x${bytesToHex(result.stateRoot)}`,
      withdrawalsRootHex:
        result.withdrawalsRoot.byteLength > 0
          ? `0x${bytesToHex(result.withdrawalsRoot)}`
          : "0x" + "00".repeat(32),
      dataHashHex: `0x${bytesToHex(rangeHash)}`,
      inboxStart,
      inboxEnd,
      txCount: entries.length,
      txHashes,
      withdrawals: withdrawalsFormatted,
      pqcAnchor: {
        algorithm: "ML-DSA-87 (FIPS-204 Level 5)",
        canonicalSignBytesHex: `0x${bytesToHex(anchorBytes)}`,
        signaturePreviewHex: `0x${bytesToHex(anchorSig).slice(0, 44)}...${bytesToHex(anchorSig).slice(-28)}`,
        signatureBytes: anchorSig.byteLength,
        localVerified: localValid,
        onChain0x0A01Verified: false,
        onChainStatus: "not-checked",
        prismEpoch: 1,
        prismBlockTimeMs: 5000,
      },
      anchoredAt: new Date().toISOString(),
    };

    this.batches.unshift(batchRecord);
    return batchRecord;
  }

  public getChainState() {
    const accounts: QorvaL2AccountRecord[] = [];
    for (const secret of this.accountsMap.values()) {
      const st = this.ledger.get(secret.accountId);
      const pubHex = `0x${bytesToHex(secret.publicKey)}`;
      accounts.push({
        accountIdHex: secret.accountIdHex,
        label: secret.label,
        role: secret.role,
        mldsa44PubkeyHex: pubHex,
        mldsa44PubkeyPreview: `${pubHex.slice(0, 26)}...${pubHex.slice(-16)}`,
        balanceUqor: st.balance.toString(),
        balanceQor: uqorToQor(st.balance),
        nonce: Number(st.nonce),
        createdAt: secret.createdAt,
      });
    }

    const seqPubHex = `0x${bytesToHex(this.sequencerPqcKey.publicKey)}`;
    const kemPubHex = `0x${bytesToHex(this.sequencerSealKey.mlkemPublicKey)}`;

    return {
      rollupId: this.rollupId,
      chainId: this.chainId,
      evmChainId: this.evmChainId,
      executionVm: this.executionVm,
      sequencing: this.sequencing,
      stateRootHex: `0x${bytesToHex(this.ledger.root())}`,
      latestBatchIndex: this.batches[0]?.batchIndex ?? 0,
      inboxSequence: this.inboxSequence,
      inboxAccumulatorHex: `0x${bytesToHex(this.inboxAccumulator)}`,
      mempoolSize: this.pendingMempool.length,
      totalBatches: this.batches.length,
      totalTransactions: this.txHistory.length + this.pendingMempool.length,
      sequencerMlDsa87PubkeyPreview: `${seqPubHex.slice(0, 28)}...${seqPubHex.slice(-18)}`,
      sequencerMlDsa87PubkeyBytes: this.sequencerPqcKey.publicKey.byteLength,
      sequencerMlKem1024PubkeyPreview: `${kemPubHex.slice(0, 28)}...${kemPubHex.slice(-18)}`,
      sequencerMlKem1024PubkeyBytes: this.sequencerSealKey.mlkemPublicKey.byteLength,
      accounts,
      mempool: this.pendingMempool.map((m) => m.txRecord),
      batches: this.batches,
      recentTransactions: [
        ...this.pendingMempool.map((m) => m.txRecord),
        ...this.txHistory,
      ].slice(0, 25),
      deployedDapps: this.dapps,
    };
  }

  public createAccount(params: {
    label: string;
    role?: QorvaL2AccountRecord["role"];
    initialDepositUqor?: string;
    autoAnchor?: boolean;
  }) {
    const seedByte = this.nextSeedByte++;
    const secret = this.registerInternalAccount(
      seedByte,
      params.label || `Developer Account #${this.accountsMap.size + 1}`,
      params.role ?? "developer"
    );
    const depositAmt = BigInt(params.initialDepositUqor || "50000000");
    if (depositAmt > 0n) {
      this.queueDepositInternal(
        secret,
        depositAmt,
        "qor1yrnfky7jq8tp33ftr6qrh43jp3gsx7a6jy6stv",
        `L1->L2 Onboarding Bridge Deposit for ${secret.label}`
      );
    }
    return {
      accountIdHex: secret.accountIdHex,
      label: secret.label,
      mldsa44PubkeyBytes: secret.publicKey.byteLength,
      queuedDepositUqor: depositAmt.toString(),
      chainState: this.getChainState(),
    };
  }

  public faucetDeposit(params: {
    accountIdHex: string;
    amountUqor: string;
    depositorBech32?: string;
  }) {
    const target = this.accountsMap.get(params.accountIdHex.toLowerCase());
    if (!target) {
      throw new Error(`Account ${params.accountIdHex} not found on Qorva L2.`);
    }
    const amt = BigInt(params.amountUqor || "25000000");
    const tx = this.queueDepositInternal(
      target,
      amt,
      params.depositorBech32 || "qor1yrnfky7jq8tp33ftr6qrh43jp3gsx7a6jy6stv",
      `L1->L2 Bridge Deposit (${uqorToQor(amt)} QOR)`
    );
    return { tx, chainState: this.getChainState() };
  }

  public submitTransfer(params: {
    fromAccountIdHex: string;
    toAccountIdHex: string;
    amountUqor: string;
    memo?: string;
    encryptWithQoreSeal?: boolean;
    dappId?: string;
  }) {
    const from = this.accountsMap.get(params.fromAccountIdHex.toLowerCase());
    const to = this.accountsMap.get(params.toAccountIdHex.toLowerCase());
    if (!from) throw new Error(`Sender L2 account ${params.fromAccountIdHex} not found.`);
    if (!to) throw new Error(`Recipient L2 account ${params.toAccountIdHex} not found.`);

    const amt = BigInt(params.amountUqor || "5000000");
    const tx = this.queueTransferInternal({
      from,
      to,
      amountUqor: amt,
      memo: params.memo || `L2 ML-DSA-44 Transfer (${uqorToQor(amt)} QOR)`,
      encryptWithQoreSeal: params.encryptWithQoreSeal ?? true,
      dappId: params.dappId,
    });
    return { tx, chainState: this.getChainState() };
  }

  public submitWithdrawal(params: {
    fromAccountIdHex: string;
    recipientBech32: string;
    amountUqor: string;
    memo?: string;
    dappId?: string;
  }) {
    const from = this.accountsMap.get(params.fromAccountIdHex.toLowerCase());
    if (!from) throw new Error(`Sender L2 account ${params.fromAccountIdHex} not found.`);
    const amt = BigInt(params.amountUqor || "5000000");
    const tx = this.queueWithdrawalInternal({
      from,
      recipientBech32:
        params.recipientBech32 || "qor1yrnfky7jq8tp33ftr6qrh43jp3gsx7a6jy6stv",
      amountUqor: amt,
      memo: params.memo || `L2->L1 Withdrawal (${uqorToQor(amt)} QOR)`,
      dappId: params.dappId,
    });
    return { tx, chainState: this.getChainState() };
  }

  public async produceAnchoredBatch(): Promise<{
    batch: QorvaL2BatchRecord;
    chainState: ReturnType<QorvaAppChainNode["getChainState"]>;
  }> {
    const batch = this.commitBatchSync();

    // Re-sign or verify the exact batch canonical bytes against Precompile 0x0A01 + 0x0C01 on live Testnet 9800!
    const canonicalBytes = hexToBytes(batch.pqcAnchor.canonicalSignBytesHex);
    const sig = pqcSign(this.sequencerPqcKey.secretKey, canonicalBytes);
    // ML-DSA signing is randomised: record the exact signature we send on-chain.
    const sigHex = bytesToHex(sig);
    batch.pqcAnchor.signaturePreviewHex = `0x${sigHex.slice(0, 44)}...${sigHex.slice(-28)}`;
    batch.pqcAnchor.signatureBytes = sig.byteLength;

    try {
      const onChain = await executeSolidityVerifierOnTestnet<
        [boolean, bigint, bigint, bigint, bigint]
      >("verifyExplicitPqcSignatureWithConsensus", [
        `0x${bytesToHex(this.sequencerPqcKey.publicKey)}` as Hex,
        `0x${bytesToHex(sig)}` as Hex,
        batch.pqcAnchor.canonicalSignBytesHex as Hex,
      ]);
      batch.pqcAnchor.onChain0x0A01Verified = onChain[0];
      batch.pqcAnchor.onChainStatus = onChain[0] ? "verified" : "rejected";
      batch.pqcAnchor.prismBlockTimeMs = Number(onChain[1]);
      batch.pqcAnchor.prismEpoch = Number(onChain[4]);
    } catch (err) {
      // Never report a local check as an on-chain one.
      batch.pqcAnchor.onChain0x0A01Verified = false;
      batch.pqcAnchor.onChainStatus = "unreachable";
      batch.pqcAnchor.onChainError = err instanceof Error ? err.message.slice(0, 240) : String(err);
    }
    batch.pqcAnchor.onChainCheckedAt = new Date().toISOString();

    return {
      batch,
      chainState: this.getChainState(),
    };
  }

  public getMerkleWitness(accountIdHex: string): QorvaMerkleWitnessResult {
    const target =
      this.accountsMap.get(accountIdHex.toLowerCase()) ??
      Array.from(this.accountsMap.values())[0];

    const stateRoot = this.ledger.root();
    const witness = this.ledger.witness(target.accountId);
    const partialTree = new QledgerPartialTree(stateRoot, [witness]);
    const reconstructedRoot = partialTree.root();
    const stateRootHex = `0x${bytesToHex(stateRoot)}`;
    const reconstructedHex = `0x${bytesToHex(reconstructedRoot)}`;

    return {
      rollupId: this.rollupId,
      stateRootHex,
      accountIdHex: target.accountIdHex,
      label: target.label,
      balanceUqor: witness.balance.toString(),
      balanceQor: uqorToQor(witness.balance),
      nonce: Number(witness.nonce),
      treeDepth: 256,
      bitmapHex: `0x${bytesToHex(witness.bitmap)}`,
      nonEmptySiblingsCount: witness.siblings.length,
      siblingsHex: witness.siblings.map((s) => `0x${bytesToHex(s)}`),
      partialTreeReconstructedRootHex: reconstructedHex,
      cryptographicProofValid: stateRootHex === reconstructedHex,
    };
  }

  public async executeDappTemplate(templateId: string) {
    const accounts = Array.from(this.accountsMap.values());
    const treasury = accounts[0];
    const darkpool = accounts[1];
    const aiAgent = accounts[2];
    const escrow = accounts[3];

    if (templateId === "darkpool-rfq") {
      this.queueTransferInternal({
        from: darkpool,
        to: aiAgent,
        amountUqor: 8_500_000n,
        memo: "DarkPool Confidential OTC Fill #204 (8.5 QOR) — Sealed via QoreSeal ML-KEM-1024",
        encryptWithQoreSeal: true,
        dappId: "darkpool-rfq",
      });
      this.queueTransferInternal({
        from: aiAgent,
        to: darkpool,
        amountUqor: 8_250_000n,
        memo: "DarkPool Counter-Leg Settlement #204 (8.25 QOR) — ML-DSA-44 Signed",
        encryptWithQoreSeal: true,
        dappId: "darkpool-rfq",
      });
      const dapp = this.dapps.find((d) => d.dappId === "darkpool-rfq");
      if (dapp) {
        dapp.txCount += 2;
        dapp.volumeUqor = (BigInt(dapp.volumeUqor) + 16_750_000n).toString();
      }
    } else if (templateId === "ai-agent-stream") {
      this.queueTransferInternal({
        from: aiAgent,
        to: treasury,
        amountUqor: 4_200_000n,
        memo: "QCAI Agent Inference Micropayment Stream #88 (4.2 QOR)",
        encryptWithQoreSeal: false,
        dappId: "ai-agent-stream",
      });
      const dapp = this.dapps.find((d) => d.dappId === "ai-agent-stream");
      if (dapp) {
        dapp.txCount += 1;
        dapp.volumeUqor = (BigInt(dapp.volumeUqor) + 4_200_000n).toString();
      }
    } else {
      this.queueTransferInternal({
        from: escrow,
        to: treasury,
        amountUqor: 6_000_000n,
        memo: "B2B Sealed-Bid Milestone Release (6.0 QOR) — QoreSeal Audited",
        encryptWithQoreSeal: true,
        dappId: "sealed-procurement",
      });
      this.queueWithdrawalInternal({
        from: escrow,
        recipientBech32: "qor1yrnfky7jq8tp33ftr6qrh43jp3gsx7a6jy6stv",
        amountUqor: 5_000_000n,
        memo: "Supplier L2->L1 Settlement Withdrawal (5.0 QOR)",
        dappId: "sealed-procurement",
      });
      const dapp = this.dapps.find((d) => d.dappId === "sealed-procurement");
      if (dapp) {
        dapp.txCount += 2;
        dapp.volumeUqor = (BigInt(dapp.volumeUqor) + 11_000_000n).toString();
      }
    }

    return await this.produceAnchoredBatch();
  }

  public async deployCustomDapp(params: {
    name: string;
    dappId?: string;
    category: QorvaEcosystemDapp["category"];
    description: string;
    initialLiquidityUqor: string;
  }) {
    const cleanId =
      (params.dappId || params.name)
        .toLowerCase()
        .replace(/[^a-z0-9-]/g, "-")
        .replace(/-+/g, "-")
        .replace(/^-|-$/g, "")
        .slice(0, 28) || `dapp-${this.dapps.length + 1}`;

    const seedByte = this.nextSeedByte++;
    const dappAccount = this.registerInternalAccount(
      seedByte,
      `${params.name} (L2 App Account)`,
      "dapp-router"
    );

    const liquidity = BigInt(params.initialLiquidityUqor || "75000000");
    this.queueDepositInternal(
      dappAccount,
      liquidity,
      "qor1yrnfky7jq8tp33ftr6qrh43jp3gsx7a6jy6stv",
      `L1->L2 Genesis Liquidity Bridge for dApp '${params.name}'`
    );

    const newDapp: QorvaEcosystemDapp = {
      dappId: cleanId,
      name: params.name,
      category: params.category,
      accountIdHex: dappAccount.accountIdHex,
      description: params.description,
      pqcPrimitives: [
        "ML-DSA-44 L2 Account",
        "QoreSeal ML-KEM-1024 Intents",
        "0x0A01 ML-DSA-87 L1 Anchor",
      ],
      txCount: 1,
      volumeUqor: liquidity.toString(),
    };
    this.dapps.unshift(newDapp);

    const anchored = await this.produceAnchoredBatch();
    return {
      dapp: newDapp,
      batch: anchored.batch,
      chainState: anchored.chainState,
    };
  }
}

declare global {
  // eslint-disable-next-line no-var
  var __QORVA_APPCHAIN_NODE__: QorvaAppChainNode | undefined;
}

export function getQorvaAppChainNode(): QorvaAppChainNode {
  if (!globalThis.__QORVA_APPCHAIN_NODE__) {
    globalThis.__QORVA_APPCHAIN_NODE__ = new QorvaAppChainNode();
  }
  return globalThis.__QORVA_APPCHAIN_NODE__;
}
