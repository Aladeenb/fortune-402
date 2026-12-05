"use client";

// Paying an order from the browser with a Hedera wallet (HashPack, Kabila and others) over
// WalletConnect. The page builds the same partly signed transfer as the buyer script, the
// wallet signs it, and the page sends it to the order's x402 pay address. The facilitator adds
// its own signature, pays the network fee and submits it. The page never sees a key.
//
// Everything here is loaded on the first press of "Pay with a wallet", not with the page.

import type { Network } from "@fortune402/shared";

/** WalletConnect needs a project id from cloud.reown.com. Without one the page shows only the other ways to pay. */
export const WALLETCONNECT_PROJECT_ID = process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID?.trim() || null;

/**
 * Nodes a transfer may name. A wallet signs one node's copy of a transaction and attaches that
 * signature to every copy, so a transfer frozen for several nodes would carry signatures that
 * do not match. Each transfer is frozen for one node, picked at random so a node that is down
 * fails one payment rather than all of them.
 */
const NODES: Record<Network, string[]> = {
  testnet: ["0.0.3", "0.0.4", "0.0.5", "0.0.6", "0.0.7"],
  mainnet: ["0.0.3", "0.0.4", "0.0.5", "0.0.6", "0.0.7", "0.0.8", "0.0.9"],
};

export interface Quote {
  orderId: string;
  network: Network;
  asset: string;
  priceRaw: string;
  payTo: string;
}

export interface Connected {
  accountId: string;
  network: Network;
  /** Signs and sends one payment of the quote. Resolves when the agent has accepted it (202). */
  pay(quote: Quote): Promise<void>;
  disconnect(): Promise<void>;
}

export class WalletError extends Error {}

type Connector = import("@hashgraph/hedera-wallet-connect/dist/lib/dapp").DAppConnector;
let connector: { network: Network; value: Promise<Connector> } | null = null;

async function getConnector(network: Network): Promise<Connector> {
  if (!WALLETCONNECT_PROJECT_ID) throw new WalletError("Paying with a wallet is not set up on this site.");
  if (connector?.network === network) return connector.value;
  if (connector) {
    // One network per page: a connection made for the other one is closed first.
    await (await connector.value).disconnectAll().catch(() => undefined);
  }
  const value = (async () => {
    const [{ DAppConnector }, shared, { LedgerId }] = await Promise.all([
      import("@hashgraph/hedera-wallet-connect/dist/lib/dapp"),
      import("@hashgraph/hedera-wallet-connect/dist/lib/shared"),
      import("@hiero-ledger/sdk"),
    ]);
    const c = new DAppConnector(
      {
        name: "Fortune 402",
        description: "Pay for a Fortune 402 review report",
        url: window.location.origin,
        icons: [`${window.location.origin}/icon.png`],
      },
      network === "mainnet" ? LedgerId.MAINNET : LedgerId.TESTNET,
      WALLETCONNECT_PROJECT_ID!,
      [shared.HederaJsonRpcMethod.SignTransaction],
      [shared.HederaSessionEvent.AccountsChanged, shared.HederaSessionEvent.ChainChanged],
      [network === "mainnet" ? shared.HederaChainId.Mainnet : shared.HederaChainId.Testnet],
      "error",
    );
    await c.init({ logger: "error" });
    return c;
  })();
  connector = { network, value };
  value.catch(() => {
    if (connector?.value === value) connector = null;
  });
  return value;
}

/**
 * Connect a wallet on the order's network. A wallet extension in this browser is used when
 * there is one; otherwise WalletConnect shows a QR code to scan with a phone wallet.
 */
export async function connectWallet(network: Network): Promise<Connected> {
  const c = await getConnector(network);
  if (c.signers.length === 0) {
    const extension = c.extensions.find((e) => e.available);
    try {
      if (extension) await c.connectExtension(extension.id);
      else await c.openModal();
    } catch (err) {
      throw new WalletError(rejected(err) ? "The wallet did not connect." : `The wallet could not connect: ${message(err)}`);
    }
  }
  const signer = c.signers[c.signers.length - 1];
  if (!signer) throw new WalletError("The wallet connected without sharing an account.");
  const accountId = signer.getAccountId().toString();
  const ledger = signer.getLedgerId().toString();
  if (ledger !== network) {
    throw new WalletError(`The wallet is on Hedera ${ledger}; this order is on Hedera ${network}. Switch the wallet's network and connect again.`);
  }

  return {
    accountId,
    network,
    disconnect: () => c.disconnectAll().catch(() => undefined),
    async pay(quote) {
      if (quote.network !== network) throw new WalletError(`This order is on Hedera ${quote.network}.`);
      const [{ x402Client }, { wrapFetchWithPayment }, { ExactHederaScheme }, sdk] = await Promise.all([
        import("@x402/core/client"),
        import("@x402/fetch"),
        import("@x402/hedera/exact/client"),
        import("@hiero-ledger/sdk"),
      ]);
      const caip2 = `hedera:${network}` as const;
      const scheme = new ExactHederaScheme({
        accountId,
        async createPartiallySignedTransferTransaction(req) {
          const feePayer = req.extra?.feePayer;
          if (typeof feePayer !== "string") throw new WalletError("The agent's terms name no fee payer.");
          const amount = BigInt(req.amount);
          const nodes = NODES[network];
          const tx = new sdk.TransferTransaction();
          if (req.asset === "0.0.0") {
            tx.addHbarTransfer(accountId, sdk.Hbar.fromTinybars((-amount).toString()));
            tx.addHbarTransfer(req.payTo, sdk.Hbar.fromTinybars(amount.toString()));
          } else {
            tx.addTokenTransfer(req.asset, accountId, -amount);
            tx.addTokenTransfer(req.asset, req.payTo, amount);
          }
          // The facilitator pays the fee, so the transaction id is the facilitator's account.
          tx.setTransactionId(sdk.TransactionId.generate(feePayer));
          tx.setNodeAccountIds([sdk.AccountId.fromString(nodes[Math.floor(Math.random() * nodes.length)]!)]);
          tx.freeze();
          let signed: InstanceType<typeof sdk.TransferTransaction>;
          try {
            signed = await signer.signTransaction(tx);
          } catch (err) {
            throw new WalletError(rejected(err) ? "The payment was not approved in the wallet. Nothing was paid." : `The wallet could not sign: ${message(err)}`);
          }
          return toBase64(signed.toBytes());
        },
      });
      const client = new x402Client().register(caip2, scheme);
      client.setSpendControls({
        maxAmountPerPayment: false,
        allowedAssets: [{ network: caip2, asset: quote.asset, maxAmountPerPayment: quote.priceRaw }],
      });
      // Pay only what was quoted, to the account that was quoted, by a transfer the wallet signs.
      client.registerPolicy((_version, accepts) =>
        accepts.filter(
          (r) =>
            r.network === caip2 &&
            r.asset === quote.asset &&
            r.amount === quote.priceRaw &&
            r.payTo === quote.payTo &&
            r.extra?.assetTransferMethod !== "transferExecutor",
        ),
      );
      const res = await wrapFetchWithPayment(fetch, client)(`/orders/${quote.orderId}/pay`, { method: "POST" });
      if (res.status === 202) return;
      let said = "";
      try {
        const body = (await res.json()) as { error?: unknown };
        said = typeof body.error === "string" ? body.error : "";
      } catch {
        // The status alone says enough.
      }
      if (res.status === 429 || res.status === 503) {
        throw new WalletError("The agent is busy. Nothing was charged; try again in a minute.");
      }
      if (/expired|TRANSACTION_EXPIRED/i.test(said)) {
        throw new WalletError("The signed payment ran out of time before it reached Hedera. Nothing was paid; press Pay again and approve within two minutes.");
      }
      throw new WalletError(
        `The payment was not accepted (${res.status})${said ? `: ${said}` : ""}. Nothing is owed unless a transfer shows on HashScan; the steps above say which.`,
      );
    },
  };
}

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function message(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (err && typeof err === "object" && "message" in err) return String((err as { message: unknown }).message);
  return String(err);
}

/** Wallets answer a refusal in several ways; all of them mean the person said no. */
function rejected(err: unknown): boolean {
  return /reject|denied|cancel|closed|user/i.test(message(err));
}
