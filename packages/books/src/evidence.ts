import { HBAR, REPORT_SCHEMA, RULE_VERSION } from "@fortune402/shared";
import type {
  AccountId,
  AccountProvenance,
  AssetId,
  AssetTotals,
  ConsensusTs,
  Facilitator,
  Network,
  Payment,
  Report,
  ReportBody,
} from "@fortune402/shared";
import { valuedAssets } from "./books";
import { canonicalHash } from "./canonical";
import { compareTs, tsToNanos, txIdAccount } from "./ids";
import { INTERMEDIARIES, INTERMEDIARY_LIST_VERSION } from "./intermediaries";
import type { Intermediary } from "./intermediaries";
import { isRelated } from "./links";
import type { MirrorTransaction } from "./mirror";
import { buildWindow } from "./snapshot";

/** A report reads at most this many transactions; beyond it the report says "partial". */
export const REPORT_TRANSACTION_CAP = 2000;

/** What every report says about itself. No numbers, ids or links: the note checker reads these too. */
export const REPORT_LIMITS: readonly string[] = [
  "Limited-scope review of transfers visible on the ledger. It is not an audit and not a certification.",
  "Service receipts are transfers settled by the facilitators listed under coverage. A seller using another facilitator is not covered.",
  "A settled transfer is an observed payment. It is not proof that work was delivered.",
  "The rules find patterns in account creation. They cannot see who owns an account, and no link found is not proof of independence.",
  "Unclassified movements are listed as they are. They are not labelled revenue or cost.",
];

export interface EvidenceInput {
  reportId: string;
  network: Network;
  subject: AccountId;
  /** The account that paid for the report; null when not known. */
  purchaser: AccountId | null;
  /** `start` is exclusive, `end` inclusive, as everywhere else. */
  window: { start: ConsensusTs; end: ConsensusTs };
  /** Indexer watermark the report is computed at. */
  watermark: ConsensusTs;
  /** Indexed settlements. Others' payments are ignored, so passing every payment is fine. */
  payments: readonly Payment[];
  provenance: readonly AccountProvenance[];
  facilitators: readonly Facilitator[];
  /**
   * Every mirror-node record of the subject account in the window, when it was read.
   * Network fees and unclassified movements come from here. Absent or null: the report
   * covers facilitator settlements only and says so.
   */
  accountRecords?: readonly MirrorTransaction[] | null;
  /** True when reading `accountRecords` stopped early. */
  accountRecordsPartial?: boolean;
  transactionCap?: number;
  intermediaries?: ReadonlyArray<Intermediary>;
}

function totals(map: Map<AssetId, bigint>, always: readonly AssetId[] = []): AssetTotals {
  const out: AssetTotals = {};
  for (const a of always) out[a] = (map.get(a) ?? 0n).toString();
  for (const [a, v] of [...map.entries()].sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0))) out[a] = v.toString();
  return out;
}

/**
 * The evidence object for one account and window: the same books, links and clusters the
 * board shows (it runs `buildWindow` on the subject's payments), plus network fees and
 * unclassified movements when the account's own records are supplied. Deterministic:
 * the same input always gives the same object. `note` is null.
 */
export function buildEvidence(input: EvidenceInput): ReportBody {
  const { network, subject, window } = input;
  const cap = input.transactionCap ?? REPORT_TRANSACTION_CAP;
  const intermediaries = input.intermediaries ?? INTERMEDIARIES;
  const lo = tsToNanos(window.start);
  const hi = tsToNanos(window.end);
  if (hi < lo) throw new Error("window ends before it starts");
  const assets = valuedAssets(network);

  const seen = new Set<string>();
  let mine = input.payments
    .filter((p) => {
      if (p.network !== network || (p.payee !== subject && p.payer !== subject)) return false;
      const ts = tsToNanos(p.consensusTs);
      if (ts <= lo || ts > hi) return false;
      const key = `${p.consensusTs}|${p.leg}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => compareTs(a.consensusTs, b.consensusTs) || a.leg - b.leg);
  let partial = false;
  if (mine.length > cap) {
    mine = mine.slice(0, cap);
    partial = true;
  }

  const built = buildWindow(network, mine, input.provenance, window.start, window.end, intermediaries);
  const row = built.rows.find((r) => r.accountId === subject);
  const account = built.accounts[subject];
  const zero = Object.fromEntries(assets.map((a) => [a, "0"]));

  // Network fees and everything that is not a facilitator settlement.
  const settlementTs = new Set(mine.map((p) => p.consensusTs));
  const fees = new Map<AssetId, bigint>();
  const unIn = new Map<AssetId, bigint>();
  const unOut = new Map<AssetId, bigint>();
  const bump = (m: Map<AssetId, bigint>, a: AssetId, v: bigint) => m.set(a, (m.get(a) ?? 0n) + v);
  const haveRecords = input.accountRecords != null;
  let otherRecords = 0;
  if (haveRecords) {
    if (input.accountRecordsPartial) partial = true;
    const room = cap - mine.length;
    const byTs = new Map<string, MirrorTransaction>();
    for (const r of input.accountRecords!) {
      const ts = tsToNanos(r.consensus_timestamp);
      if (ts <= lo || ts > hi) continue;
      byTs.set(r.consensus_timestamp, r);
    }
    const records = [...byTs.values()].sort((a, b) => compareTs(a.consensus_timestamp, b.consensus_timestamp));
    for (const r of records) {
      const isSettlement = settlementTs.has(r.consensus_timestamp);
      if (!isSettlement) {
        if (otherRecords >= room) {
          partial = true;
          break;
        }
        otherRecords += 1;
      }
      const paidByMe = r.nonce === 0 && txIdAccount(r.transaction_id) === subject;
      let fee = 0n;
      if (paidByMe && typeof r.charged_tx_fee === "number" && Number.isSafeInteger(r.charged_tx_fee)) {
        fee = BigInt(r.charged_tx_fee);
        if (fee > 0n) bump(fees, HBAR, fee);
      }
      if (isSettlement) continue;
      const net = new Map<AssetId, bigint>();
      let exact = true;
      for (const t of r.transfers ?? []) {
        if (t.account !== subject) continue;
        if (!Number.isSafeInteger(t.amount)) exact = false;
        else bump(net, HBAR, BigInt(t.amount));
      }
      for (const t of r.token_transfers ?? []) {
        if (t.account !== subject) continue;
        if (!Number.isSafeInteger(t.amount)) exact = false;
        else bump(net, t.token_id, BigInt(t.amount));
      }
      if (!exact) {
        partial = true;
        continue;
      }
      // The fee is already counted above; what is left is the movement itself.
      if (fee > 0n) bump(net, HBAR, fee);
      for (const [asset, v] of net) {
        if (v > 0n) bump(unIn, asset, v);
        else if (v < 0n) bump(unOut, asset, -v);
      }
    }
  } else {
    partial = true;
  }

  const counterparties = (account?.counterparties ?? []).map((c) => ({
    account: c.payer,
    payment_count: c.paymentCount,
    amount_raw: { ...c.amountRaw },
    related: isRelated(c.links),
    cluster: c.cluster ?? null,
    creator: c.creator,
    created_ts: c.createdTs,
    first_seen_ts: c.firstSeenTs,
    last_seen_ts: c.lastSeenTs,
  }));

  return {
    report_id: input.reportId,
    schema: REPORT_SCHEMA,
    rule_version: RULE_VERSION,
    intermediary_list_version: INTERMEDIARY_LIST_VERSION,
    network,
    subject,
    purchaser: input.purchaser,
    window: { start: window.start, end: window.end },
    watermark: input.watermark,
    rate_version: null,
    totals: {
      service_receipts: { ...(row?.externalRaw ?? zero) },
      related_party: { ...(row?.relatedRaw ?? zero) },
      inputs: { ...(row?.paidOutRaw ?? zero) },
      network_fees: totals(fees, [HBAR]),
      unclassified_in: totals(unIn, [HBAR]),
      unclassified_out: totals(unOut, [HBAR]),
    },
    counts: {
      independent_payers: row?.payerCount ?? 0,
      external_accounts: row?.externalAccountCount ?? 0,
      external_payments: row?.paymentCount ?? 0,
      total_payers: row?.totalPayerCount ?? 0,
      total_payments: row?.totalPaymentCount ?? 0,
      not_enough_history: row?.notEnoughHistory ?? true,
    },
    counterparties,
    links: (account?.links ?? []).map((l) => ({
      payer: l.payer,
      rule: l.rule,
      kind: l.kind,
      evidence_ts: l.evidenceTs,
      shared_ancestor: l.sharedAncestor ?? null,
      path: (l.path ?? []).map((s) => ({ account: s.account, creator: s.creator, createdTs: s.createdTs })),
    })),
    clusters: (account?.clusters ?? []).map((c) => ({
      creator: c.creator,
      payers: [...c.payers],
      evidence_ts: c.evidenceTs,
    })),
    indicators: (row?.indicators ?? []).map((i) => ({
      rule: i.rule,
      payer: i.payer,
      sample_size: i.sampleSize,
      creator: i.creator ?? null,
      payer_count: i.payerCount ?? null,
    })),
    coverage: {
      transactions: mine.length + otherRecords,
      partial,
      account_records: haveRecords,
      facilitators: input.facilitators
        .filter((f) => f.network === network)
        .map((f) => ({
          fee_payer: f.feePayer,
          name: f.name,
          indexed_since: f.indexedSince,
          scanned_through: f.scannedThrough,
        }))
        .sort((a, b) => (a.fee_payer < b.fee_payer ? -1 : a.fee_payer > b.fee_payer ? 1 : 0)),
    },
    limits: [...REPORT_LIMITS],
    note: null,
  };
}

/**
 * A stable report id for an order. It is a hash, so it gives nothing away about the
 * order, and building the same order twice gives the same id.
 */
export function reportId(network: Network, orderId: string): string {
  return `rpt_${canonicalHash({ network, order: orderId, t: "f402.report-id" }).slice(0, 32)}`;
}

/** The SHA-256 of a report: over the canonical form of everything except `sha256` itself. */
export function reportHash(body: ReportBody | Report): string {
  const { sha256: _ignored, ...rest } = body as Report;
  return canonicalHash(rest);
}

/** Attach the hash. The result is what is stored and served. */
export function sealReport(body: ReportBody): Report {
  return { ...body, sha256: reportHash(body) };
}

/** True when a served report still matches its own hash. */
export function verifyReport(report: Report): boolean {
  return typeof report.sha256 === "string" && reportHash(report) === report.sha256;
}
