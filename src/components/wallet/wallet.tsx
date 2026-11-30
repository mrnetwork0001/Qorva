"use client";

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import {
  QOREX_DOWNLOAD_URLS,
  findQorexEip1193,
  getQorexNative,
  isQorexIntegrationError,
  qorexSignAndBroadcast,
  type QorexSignAndBroadcastResult,
} from "@qorechain/qorex-types";

/**
 * QoreX connection for Qorva. Connecting shares only your public qor1 address with this page.
 * Qorva never asks for keys: every transaction is built unsigned by Qorva's server and handed to
 * QoreX, which shows it to you, adds the hybrid secp256k1 + ML-DSA-87 signature and broadcasts it.
 */

export const CHAIN_ID = "qorechain-diana";
export const QOREX_INSTALL_URL = QOREX_DOWNLOAD_URLS.chrome;
const REMEMBER = "qorva.wallet"; // "connected" only; the address itself is never stored

/**
 * Which QoreChain network QoreX has selected. QoreX signs only on the selected network, and today it
 * does not let a website switch it (wallet_switchEthereumChain is refused for any other chain and
 * wallet_addEthereumChain is unsupported; both networks are built in). It does report the selection
 * through its EVM provider: eth_chainId 0x2648 = testnet (9800), 0x2649 = mainnet (9801).
 */
export type QorexNetwork = "testnet" | "mainnet" | "unknown";
const TESTNET_EVM = "0x2648";
const MAINNET_EVM = "0x2649";

/** QoreX's EVM provider: announced through EIP-6963, and also injected at window.qorex.evm. */
function qorexEvm() {
  const injected = (window as unknown as { qorex?: { evm?: { isQoreX?: boolean; request?: unknown } } }).qorex?.evm;
  return findQorexEip1193() ?? (injected?.isQoreX && typeof injected.request === "function" ? (injected as ReturnType<typeof findQorexEip1193>) : undefined);
}

async function readNetwork(): Promise<QorexNetwork> {
  const evm = qorexEvm();
  if (!evm) return "unknown";
  try {
    const id = String(await evm.request({ method: "eth_chainId" })).toLowerCase();
    return id === TESTNET_EVM ? "testnet" : id === MAINNET_EVM ? "mainnet" : "unknown";
  } catch {
    return "unknown";
  }
}

/** Ask QoreX to move to the testnet. Refused by current QoreX builds; works as soon as QoreX allows it. */
async function requestTestnet() {
  try {
    await getQorexNative()?.experimentalSuggestChain({ chainId: CHAIN_ID });
  } catch {
    /* built in; nothing to add */
  }
  try {
    await qorexEvm()?.request({ method: "wallet_switchEthereumChain", params: [{ chainId: TESTNET_EVM }] });
  } catch {
    /* refused while another network is selected */
  }
}

export interface UnsignedTx {
  chainId: string;
  messages: { typeUrl: string; value: string }[];
  memo: string;
  gasLimit: number;
  summary: string;
  details: Record<string, string | number>;
}

type Status = "checking" | "absent" | "disconnected" | "connecting" | "connected";

interface WalletState {
  status: Status;
  address?: string;
  error?: string;
  /** Open the wallet picker (every Connect button in the app calls this). */
  connect(): void;
  /** Connect QoreX directly; used by the picker. Resolves true when connected. */
  connectQorex(): Promise<boolean>;
  pickerOpen: boolean;
  closePicker(): void;
  disconnect(): void;
  /** Hand an unsigned transaction to QoreX. Resolves with QoreX's result (code 0 = included). */
  sign(tx: UnsignedTx): Promise<QorexSignAndBroadcastResult>;
  /** The network QoreX has selected (checked on connect, before every signature, and every few seconds). */
  network: QorexNetwork;
  /** Request the testnet and re-read the selection. Resolves to the network now selected. */
  ensureTestnet(): Promise<QorexNetwork>;
}

const Ctx = createContext<WalletState | null>(null);

function explain(e: unknown) {
  if (isQorexIntegrationError(e, "QOREX_NOT_INSTALLED")) return "QoreX is not installed in this browser.";
  if (isQorexIntegrationError(e, "QOREX_NOT_SUPPORTED_YET")) return "Your QoreX version cannot sign this yet. Update QoreX and try again.";
  const m = e instanceof Error ? e.message : String(e);
  if (/unsupported chain/i.test(m)) return "Switch QoreX to the QoreChain testnet (qorechain-diana) and try again.";
  if (/reject|denied|cancel/i.test(m)) return "You declined the request in QoreX.";
  return m;
}

export function WalletProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<Status>("checking");
  const [address, setAddress] = useState<string>();
  const [error, setError] = useState<string>();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [network, setNetwork] = useState<QorexNetwork>("unknown");

  const ensureTestnet = useCallback(async () => {
    let n = await readNetwork();
    if (n === "mainnet") {
      await requestTestnet();
      n = await readNetwork();
    }
    setNetwork(n);
    return n;
  }, []);

  // QoreX does not emit chainChanged yet, so re-read the selection while connected and on focus.
  useEffect(() => {
    if (status !== "connected") return;
    let alive = true;
    const check = () => readNetwork().then((n) => alive && setNetwork(n));
    // First look after (re)connecting also asks QoreX to move to the testnet if it is elsewhere.
    ensureTestnet();
    const id = setInterval(check, 4000);
    window.addEventListener("focus", check);
    return () => {
      alive = false;
      clearInterval(id);
      window.removeEventListener("focus", check);
    };
  }, [status, ensureTestnet]);

  // Extensions inject after the page starts, so look for QoreX for a couple of seconds.
  useEffect(() => {
    let tries = 0;
    const look = () => {
      const native = getQorexNative();
      if (native) {
        clearInterval(id);
        if (localStorage.getItem(REMEMBER) === "connected") {
          // The site was approved before: read the active account without a new prompt.
          native
            .getKey(CHAIN_ID)
            .then((k) => {
              setAddress(k.bech32Address);
              setStatus("connected");
            })
            .catch(() => setStatus("disconnected"));
        } else setStatus("disconnected");
      } else if (++tries > 12) {
        clearInterval(id);
        setStatus("absent");
      }
    };
    const id = setInterval(look, 200);
    look();
    return () => clearInterval(id);
  }, []);

  const connectQorex = useCallback(async () => {
    const native = getQorexNative();
    if (!native) {
      setStatus("absent");
      return false;
    }
    setError(undefined);
    setStatus("connecting");
    try {
      await native.enable(CHAIN_ID);
      const key = await native.getKey(CHAIN_ID);
      setAddress(key.bech32Address);
      setStatus("connected");
      await ensureTestnet();
      localStorage.setItem(REMEMBER, "connected");
      setPickerOpen(false);
      return true;
    } catch (e) {
      setError(explain(e));
      setStatus("disconnected");
      return false;
    }
  }, [ensureTestnet]);

  const connect = useCallback(() => {
    setError(undefined);
    setPickerOpen(true);
  }, []);
  const closePicker = useCallback(() => setPickerOpen(false), []);

  const disconnect = useCallback(() => {
    localStorage.removeItem(REMEMBER);
    setAddress(undefined);
    setStatus(getQorexNative() ? "disconnected" : "absent");
  }, []);

  const sign = useCallback(
    async (tx: UnsignedTx) => {
      if (!address) throw new Error("Connect QoreX first.");
      // Never hand QoreX a testnet transaction while it is on mainnet: it would fail in the wallet.
      if ((await ensureTestnet()) === "mainnet") {
        throw new Error("QoreX is on QoreChain Mainnet. Switch it to QoreChain Testnet, then sign again.");
      }
      try {
        return await qorexSignAndBroadcast({ chainId: tx.chainId, messages: tx.messages, memo: tx.memo, gasLimit: tx.gasLimit });
      } catch (e) {
        throw new Error(explain(e));
      }
    },
    [address, ensureTestnet]
  );

  const value = useMemo(
    () => ({ status, address, error, connect, connectQorex, pickerOpen, closePicker, disconnect, sign, network, ensureTestnet }),
    [status, address, error, connect, connectQorex, pickerOpen, closePicker, disconnect, sign, network, ensureTestnet]
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useQorex(): WalletState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useQorex must be used inside <WalletProvider>.");
  return v;
}

export const shortAddr = (a?: string) => (a ? `${a.slice(0, 9)}…${a.slice(-5)}` : "");

/** Ask Qorva's server for an unsigned transaction. */
export async function buildTx(body: Record<string, unknown>): Promise<UnsignedTx> {
  const r = await fetch("/api/wallet/build", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json();
  if (!j.ok) throw new Error(j.error);
  return j.tx as UnsignedTx;
}
