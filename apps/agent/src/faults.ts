/** The moments just before and just after each outside call, for crash tests. */
export type FaultPoint =
  | "before_settle"
  | "after_settle"
  | "before_publish"
  | "after_publish"
  | "before_refund_prepare"
  | "after_refund_prepare"
  | "before_refund_submit"
  | "after_refund_submit"
  /** A record of the account was booked; how far the reading got is not stored yet. */
  | "after_ledger_book";

/** Thrown by a test's fault hook to stand for the process dying: nothing is cleaned up. */
export class Crash extends Error {}
