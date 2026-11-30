"use client";

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import {
  QOREX_DOWNLOAD_URLS,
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
  connect(): Promise<void>;
  disconnect(): void;
  /** Hand an unsigned transaction to QoreX. Resolves with QoreX's result (code 0 = included). */
  sign(tx: UnsignedTx): Promise<QorexSignAndBroadcastResult>;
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

  const connect = useCallback(async () => {
    const native = getQorexNative();
    if (!native) {
      setStatus("absent");
      return;
    }
    setError(undefined);
    setStatus("connecting");
    try {
      await native.enable(CHAIN_ID);
      const key = await native.getKey(CHAIN_ID);
      setAddress(key.bech32Address);
      setStatus("connected");
      localStorage.setItem(REMEMBER, "connected");
    } catch (e) {
      setError(explain(e));
      setStatus("disconnected");
    }
  }, []);

  const disconnect = useCallback(() => {
    localStorage.removeItem(REMEMBER);
    setAddress(undefined);
    setStatus(getQorexNative() ? "disconnected" : "absent");
  }, []);

  const sign = useCallback(
    async (tx: UnsignedTx) => {
      if (!address) throw new Error("Connect QoreX first.");
      try {
        return await qorexSignAndBroadcast({ chainId: tx.chainId, messages: tx.messages, memo: tx.memo, gasLimit: tx.gasLimit });
      } catch (e) {
        throw new Error(explain(e));
      }
    },
    [address]
  );

  const value = useMemo(() => ({ status, address, error, connect, disconnect, sign }), [status, address, error, connect, disconnect, sign]);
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
