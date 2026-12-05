"use client";

import { useState } from "react";
import { toast } from "sonner";
import type { Network } from "@fortune402/shared";
import { connectWallet, WalletError, type Connected, type Quote } from "@/lib/wallet";

type Step = "idle" | "connecting" | "signing" | "sent";

/**
 * Pay one quoted order with a Hedera wallet. Two presses: connect, then pay. The wallet shows
 * the exact transfer before it signs; nothing moves until the person approves it there.
 */
export function WalletPay({ quote, subject, price }: { quote: Quote; subject: string; price: string }) {
  const [wallet, setWallet] = useState<Connected | null>(null);
  const [step, setStep] = useState<Step>("idle");
  const [error, setError] = useState<string | null>(null);

  async function connect() {
    setError(null);
    setStep("connecting");
    try {
      setWallet(await connectWallet(quote.network as Network));
    } catch (err) {
      setError(err instanceof WalletError ? err.message : "The wallet could not connect. Try again.");
    } finally {
      setStep("idle");
    }
  }

  async function pay() {
    if (!wallet) return;
    setError(null);
    setStep("signing");
    try {
      await wallet.pay(quote);
      setStep("sent");
      toast.success("Payment sent");
    } catch (err) {
      setStep("idle");
      setError(err instanceof WalletError ? err.message : `The payment did not go through: ${(err as Error).message}`);
    }
  }

  async function disconnect() {
    await wallet?.disconnect();
    setWallet(null);
    setError(null);
  }

  const self = wallet?.accountId === subject;

  return (
    <div className="wallet-pay" data-tour="wallet">
      {!wallet ? (
        <button type="button" className="btn primary" onClick={connect} disabled={step === "connecting"}>
          {step === "connecting" ? "Waiting for the wallet…" : "Connect a wallet"}
        </button>
      ) : (
        <>
          <p className="wallet-line">
            Paying from <span className="mono">{wallet.accountId}</span> on Hedera {wallet.network}.{" "}
            <button type="button" className="link-btn" onClick={disconnect} disabled={step === "signing"}>
              Use another account
            </button>
          </p>
          <button type="button" className="btn primary" onClick={pay} disabled={step !== "idle"}>
            {step === "signing" ? "Approve it in the wallet…" : step === "sent" ? "Paid" : `Pay ${price}`}
          </button>
          <p className="hint-text">
            {self
              ? "This account is the subject, so the report will be public and its fingerprint goes to HCS."
              : `The report will be private: a report is public only when ${subject} itself pays.`}{" "}
            Approve within two minutes; the facilitator pays the network fee.
          </p>
        </>
      )}
      {error && (
        <p className="wallet-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
