import { NextRequest, NextResponse } from "next/server";
import { getQorvaAppChainNode } from "../../../../lib/qorva-appchain-node";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const node = getQorvaAppChainNode();
    const method = req.nextUrl.searchParams.get("method") ?? "qorva_getChainState";

    if (method === "qorva_getChainState") {
      return NextResponse.json({
        jsonrpc: "2.0",
        id: 1,
        result: node.getChainState(),
      });
    }

    if (method === "qorva_getMerkleWitness") {
      const accountIdHex = req.nextUrl.searchParams.get("accountIdHex") ?? "";
      return NextResponse.json({
        jsonrpc: "2.0",
        id: 1,
        result: node.getMerkleWitness(accountIdHex),
      });
    }

    return NextResponse.json(
      {
        jsonrpc: "2.0",
        id: 1,
        error: { code: -32601, message: `Unknown method: ${method}` },
      },
      { status: 400 }
    );
  } catch (err) {
    return NextResponse.json(
      {
        jsonrpc: "2.0",
        id: 1,
        error: {
          code: -32603,
          message: err instanceof Error ? err.message : String(err),
        },
      },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  let rpcId: number | string = 1;
  try {
    const body = await req.json();
    rpcId = body.id ?? 1;
    const method = body.method as string;
    const params = (body.params ?? {}) as Record<string, unknown>;
    const node = getQorvaAppChainNode();

    if (method === "qorva_getChainState") {
      return NextResponse.json({
        jsonrpc: "2.0",
        id: rpcId,
        result: node.getChainState(),
      });
    }

    if (method === "qorva_createAccount") {
      const result = node.createAccount({
        label: String(params.label ?? "New dApp Account"),
        role: (params.role as "developer") ?? "developer",
        initialDepositUqor: String(params.initialDepositUqor ?? "50000000"),
      });
      return NextResponse.json({ jsonrpc: "2.0", id: rpcId, result });
    }

    if (method === "qorva_faucetDeposit") {
      const result = node.faucetDeposit({
        accountIdHex: String(params.accountIdHex ?? ""),
        amountUqor: String(params.amountUqor ?? "25000000"),
        depositorBech32: params.depositorBech32 ? String(params.depositorBech32) : undefined,
      });
      return NextResponse.json({ jsonrpc: "2.0", id: rpcId, result });
    }

    if (method === "qorva_sendTransaction") {
      const result = node.submitTransfer({
        fromAccountIdHex: String(params.fromAccountIdHex ?? ""),
        toAccountIdHex: String(params.toAccountIdHex ?? ""),
        amountUqor: String(params.amountUqor ?? "5000000"),
        memo: params.memo ? String(params.memo) : undefined,
        encryptWithQoreSeal: Boolean(params.encryptWithQoreSeal ?? true),
        dappId: params.dappId ? String(params.dappId) : undefined,
      });
      return NextResponse.json({ jsonrpc: "2.0", id: rpcId, result });
    }

    if (method === "qorva_initiateWithdrawal") {
      const result = node.submitWithdrawal({
        fromAccountIdHex: String(params.fromAccountIdHex ?? ""),
        recipientBech32: String(
          params.recipientBech32 ?? "qor1yrnfky7jq8tp33ftr6qrh43jp3gsx7a6jy6stv"
        ),
        amountUqor: String(params.amountUqor ?? "5000000"),
        memo: params.memo ? String(params.memo) : undefined,
      });
      return NextResponse.json({ jsonrpc: "2.0", id: rpcId, result });
    }

    if (method === "qorva_produceAnchoredBatch") {
      const result = await node.produceAnchoredBatch();
      return NextResponse.json({ jsonrpc: "2.0", id: rpcId, result });
    }

    if (method === "qorva_getMerkleWitness") {
      const result = node.getMerkleWitness(String(params.accountIdHex ?? ""));
      return NextResponse.json({ jsonrpc: "2.0", id: rpcId, result });
    }

    if (method === "qorva_executeDappTemplate") {
      const result = await node.executeDappTemplate(
        String(params.templateId ?? "darkpool-rfq")
      );
      return NextResponse.json({ jsonrpc: "2.0", id: rpcId, result });
    }

    if (method === "qorva_deployDapp") {
      const result = await node.deployCustomDapp({
        name: String(params.name ?? "Quantum Perps DEX"),
        dappId: params.dappId ? String(params.dappId) : undefined,
        category:
          (params.category as "DeFi / Dark-Pool" | "AI Agents" | "Enterprise Escrow") ??
          "DeFi / Dark-Pool",
        description: String(
          params.description ??
            "Custom post-quantum application deployed on Qorva L2 App-Chain with ML-DSA-44 execution and QoreSeal ML-KEM-1024 privacy."
        ),
        initialLiquidityUqor: String(params.initialLiquidityUqor ?? "75000000"),
      });
      return NextResponse.json({ jsonrpc: "2.0", id: rpcId, result });
    }

    return NextResponse.json(
      {
        jsonrpc: "2.0",
        id: rpcId,
        error: { code: -32601, message: `Method not found: ${method}` },
      },
      { status: 400 }
    );
  } catch (err) {
    return NextResponse.json(
      {
        jsonrpc: "2.0",
        id: rpcId,
        error: {
          code: -32603,
          message: err instanceof Error ? err.message : String(err),
        },
      },
      { status: 500 }
    );
  }
}
