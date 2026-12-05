"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { ORDER_SECRET, obj, recallSecret, rememberSecret, secretFromHash, str, type Json } from "@/lib/paid";
import { ReportView } from "./ReportView";

type Load =
  | { kind: "looking" }
  | { kind: "no_secret" }
  | { kind: "not_found" }
  | { kind: "unreachable" }
  | { kind: "ok"; report: Json; visibility: string | null; hcs: Json | null };

/**
 * A report the server could not read without a secret. The browser tries with the secret in
 * the part of the address after "#", which it never sends to a server except as the
 * `x-order-secret` header of this one request.
 */
export function PrivateReport({ id }: { id: string }) {
  const [load, setLoad] = useState<Load>({ kind: "looking" });
  const [pasted, setPasted] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let stopped = false;
    async function read() {
      const secret = secretFromHash(window.location.hash) ?? recallSecret(id);
      if (!secret) {
        setLoad({ kind: "no_secret" });
        return;
      }
      setLoad({ kind: "looking" });
      try {
        const res = await fetch(`/reports/${id}?envelope`, { headers: { "x-order-secret": secret }, cache: "no-store" });
        if (stopped) return;
        if (res.status === 404) {
          setLoad({ kind: "not_found" });
          return;
        }
        const body = res.ok ? obj(await res.json()) : null;
        const report = obj(body?.report);
        if (stopped) return;
        if (!body || !report) {
          setLoad({ kind: "unreachable" });
          return;
        }
        rememberSecret(id, secret);
        setLoad({ kind: "ok", report, visibility: str(body.visibility), hcs: obj(body.hcs) });
      } catch {
        if (!stopped) setLoad({ kind: "unreachable" });
      }
    }
    void read();
    window.addEventListener("hashchange", read);
    return () => {
      stopped = true;
      window.removeEventListener("hashchange", read);
    };
  }, [id, attempt]);

  function paste(event: FormEvent) {
    event.preventDefault();
    const value = pasted.trim().replace(/^#?secret=/, "");
    if (!ORDER_SECRET.test(value)) {
      toast.error("That is not an order secret. It is 64 characters, 0 to 9 and a to f.");
      return;
    }
    window.history.replaceState(null, "", `${window.location.pathname}#secret=${value}`);
    setAttempt((n) => n + 1);
  }

  if (load.kind === "ok") {
    return (
      <div className="arrive">
        <ReportView report={load.report} visibility={load.visibility} hcs={load.hcs} />
      </div>
    );
  }

  if (load.kind === "looking") {
    return (
      <div className="card">
        <p className="loading">Reading the report…</p>
      </div>
    );
  }

  if (load.kind === "unreachable") {
    return (
      <div className="card arrive">
        <h2>The report service is not reachable right now</h2>
        <p>The report could not be read. It is stored by the agent and nothing is lost. Try again in a minute.</p>
        <div className="actions">
          <button type="button" className="btn" onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="card arrive">
      <h2>Not found, or private</h2>
      <p>
        There is no public report at this address. Either it does not exist, or it is private: a report is public
        only when the account under review paid for it itself, and every other report can be read only by its
        buyer. The agent gives the same answer in both cases, on purpose.
      </p>
      <p>
        {load.kind === "no_secret"
          ? "If you bought this report, open the link you were given: it ends in #secret= and your order secret. Or paste the secret here."
          : "The secret in this address does not open this report. If you bought it, check the link, or paste the order secret here."}
      </p>
      <form onSubmit={paste} className="field" style={{ marginTop: 12 }}>
        <label htmlFor="secret">Order secret</label>
        <input
          id="secret"
          className="input"
          style={{ maxWidth: "none" }}
          value={pasted}
          onChange={(e) => setPasted(e.target.value)}
          placeholder="64 characters, 0-9 and a-f"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
        />
        <div className="actions">
          <button type="submit" className="btn">
            Read the report
          </button>
          <Link className="btn quiet" href="/order">
            Order a review
          </Link>
        </div>
      </form>
      <p className="note">The secret stays in your browser. It is sent only as a header when this page asks for the report.</p>
    </div>
  );
}
