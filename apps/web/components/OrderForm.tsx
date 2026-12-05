"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Tooltip } from "@base-ui/react/tooltip";
import { toast } from "sonner";
import type { Network } from "@fortune402/shared";
import type { WindowKey } from "@/lib/data";
import { WINDOW_LABEL, formatTs } from "@/lib/format";
import { Info } from "./Info";
import { Tip } from "./Tips";
import {
  BEGINNING,
  ORDER_ID,
  ORDER_NETWORKS,
  ORDER_SECRET,
  ORDER_WINDOWS,
  REPORT_ID,
  exactAmount,
  isAccountId,
  obj,
  orderError,
  rememberSecret,
  reportHref,
  sevenDaysBefore,
  str,
  type Json,
} from "@/lib/paid";

/** What the agent offers on one network, read from its health answer when the page was built. */
export interface Offer {
  network: Network;
  /** False when the agent does not list the network. */
  served: boolean;
  asset: string | null;
  priceRaw: string | null;
  /** The last consensus time the agent has data for. A window cannot end after it. */
  watermark: string | null;
  /** Where each of the board's windows starts on this network. */
  hackStart: string;
  allStart: string | null;
}

interface Props {
  offers: Offer[];
  /** False when the agent's health could not be read at all. */
  reachable: boolean;
  initial: { network: Network; subject: string; window: WindowKey };
}

type Visibility = "public" | "private";

/** "All" starts where the board's does, or at the start of the ledger when that is not known. */
function windowStart(offer: Offer | undefined, window: WindowKey): string | null {
  if (window === "all") return offer?.allStart ?? BEGINNING;
  if (!offer) return null;
  if (window === "hackathon") return offer.hackStart;
  return offer.watermark ? sevenDaysBefore(offer.watermark) : null;
}

export function OrderForm({ offers, reachable, initial }: Props) {
  const router = useRouter();
  // A network that is not on sale cannot be picked: start on one that is, when there is one.
  const servedNetwork = (n: Network) => offers.find((o) => o.network === n)?.served ?? false;
  const [network, setNetwork] = useState<Network>(() =>
    !reachable || servedNetwork(initial.network) ? initial.network : (ORDER_NETWORKS.find(servedNetwork) ?? initial.network),
  );
  const [subject, setSubject] = useState(initial.subject);
  const [window, setWindow] = useState<WindowKey>(initial.window);
  const [visibility, setVisibility] = useState<Visibility>("private");
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** A public report that already covers the request: nothing to pay. */
  const [free, setFree] = useState<string | null>(null);

  const offer = offers.find((o) => o.network === network);
  const trimmed = subject.trim();
  const subjectOk = isAccountId(trimmed);
  const showSubjectError = touched && !subjectOk;
  const price = offer?.asset && offer.priceRaw ? exactAmount(network, offer.asset, offer.priceRaw) : null;
  const start = windowStart(offer, window);
  // With the agent's health unread, nothing is known to be unavailable: let the person try.
  const available = (n: Network) => !reachable || servedNetwork(n);
  const canOrder = available(network);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setTouched(true);
    setError(null);
    setFree(null);
    if (!subjectOk || busy || !canOrder) return;
    if (window !== "hackathon" && !start) {
      // Never fall back to another window without saying so.
      setError("The agent's last-read time is not known right now, so a 7-day window cannot be worked out. Reload this page, or choose another window.");
      return;
    }
    setBusy(true);
    try {
      // The board's default window is also the agent's default, so it is left out. The
      // window always ends at the agent's own watermark: it knows it better than this page.
      const body: Json = { network, subject: trimmed, visibility };
      if (window !== "hackathon" && start) body.window = { start };
      const res = await fetch("/orders", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        cache: "no-store",
      });
      let answer: Json | null = null;
      try {
        answer = obj(await res.json());
      } catch {
        answer = null;
      }
      if (!res.ok) {
        setError(orderError(res.status, answer));
        return;
      }
      const reportId = str(answer?.report_id);
      if (answer?.free === true && reportId && REPORT_ID.test(reportId)) {
        setFree(reportId);
        return;
      }
      const id = str(answer?.order_id);
      const secret = str(answer?.order_secret);
      if (!id || !secret || !ORDER_ID.test(id) || !ORDER_SECRET.test(secret)) {
        setError("The agent answered, but not with a quote this page can read. Nothing was charged. Try again.");
        return;
      }
      rememberSecret(id, secret);
      toast.success("Quote ready");
      // The secret goes after the "#": a browser keeps that part to itself.
      router.push(`/order/${id}#secret=${secret}`);
    } catch {
      setError("This site could not be reached. Check your connection and try again. Nothing was ordered.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card order-form" onSubmit={submit} noValidate>

      <fieldset className="field">
        <legend>Network</legend>
        <div className="seg">
          {ORDER_NETWORKS.map((n) => {
            const pill = (
              <label key={n}>
                <input
                  type="radio"
                  name="network"
                  value={n}
                  checked={network === n}
                  disabled={!available(n)}
                  onChange={() => setNetwork(n)}
                />
                <span>{n}</span>
              </label>
            );
            if (available(n)) return pill;
            // Not on sale yet: greyed out, and "Soon" on hover or focus.
            return (
              <Tooltip.Root key={n}>
                <Tooltip.Trigger render={<div className="seg-soon" tabIndex={0} />} aria-label={`Hedera ${n}: soon`}>
                  {pill}
                </Tooltip.Trigger>
                <Tooltip.Portal>
                  <Tooltip.Positioner side="top" align="center" sideOffset={8} collisionPadding={10}>
                    <Tooltip.Popup className="tip soon">Soon</Tooltip.Popup>
                  </Tooltip.Positioner>
                </Tooltip.Portal>
              </Tooltip.Root>
            );
          })}
        </div>
      </fieldset>

      <div className="field">
        <label htmlFor="subject">Account</label>
        <input
          id="subject"
          name="subject"
          className="input pill"
          value={subject}
          onChange={(e) => setSubject(e.target.value)}
          onBlur={() => setTouched(subject.trim() !== "")}
          placeholder="0.0.1234"
          inputMode="decimal"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={32}
          aria-invalid={showSubjectError}
          aria-describedby={showSubjectError ? "subject-help" : undefined}
        />
        {showSubjectError && (
          <p className="field-error" id="subject-help" role="alert">
            {trimmed === ""
              ? "Enter the account id to review, such as 0.0.1234."
              : "That is not a Hedera account id. It looks like 0.0.1234: three numbers with dots between them."}
          </p>
        )}
      </div>

      <fieldset className="field">
        <legend>Window</legend>
        <div className="seg">
          {ORDER_WINDOWS.map((w) => (
            <label key={w}>
              <input type="radio" name="window" value={w} checked={window === w} onChange={() => setWindow(w)} />
              <span>{WINDOW_LABEL[w]}</span>
            </label>
          ))}
        </div>
        <p className="hint">
          {start === BEGINNING
            ? "From the account's first transfer to the last data the agent has read."
            : start && offer?.watermark
              ? `From ${formatTs(start)} to the last data the agent has read, now ${formatTs(offer.watermark)}.`
              : "The window ends at the last data the agent has read."}
        </p>
      </fieldset>

      <fieldset className="field">
        <legend>
          <Info
            label="Visibility"
            content="A report is public only when the account under review pays for it itself, by a direct transfer. Any other payment keeps it private to the buyer, whatever is asked here."
          >
            Visibility
          </Info>
        </legend>
        <div className="seg">
          <label>
            <input
              type="radio"
              name="visibility"
              value="private"
              checked={visibility === "private"}
              onChange={() => setVisibility("private")}
            />
            <span>Private</span>
          </label>
          <label>
            <input
              type="radio"
              name="visibility"
              value="public"
              checked={visibility === "public"}
              onChange={() => setVisibility("public")}
            />
            <span>Public</span>
          </label>
        </div>
      </fieldset>

      <div className="order-foot">
        <div className="price">
          {canOrder ? (price ?? "Price on the quote") : "Not on sale here"}
          {!canOrder && <small>The agent does not serve Hedera {network} yet. Choose a network it serves.</small>}
        </div>
        <Tip id="quote">
          <button type="submit" className="btn primary" disabled={busy || !canOrder}>
            {busy ? "Asking the agent…" : "Get a quote"}
          </button>
        </Tip>
      </div>

      {error && (
        <p className="form-error arrive" role="alert">
          {error}
        </p>
      )}
      {free && (
        <p className="form-error arrive" role="status">
          A public report already covers this account, window and rule version, so there is nothing to pay.{" "}
          <Link href={reportHref(free)}>Read the report</Link>
        </p>
      )}
    </form>
  );
}
