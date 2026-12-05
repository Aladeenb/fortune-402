import type { Metadata } from "next";
import Link from "next/link";
import { HACK_START, compareTs, windowStarts } from "@fortune402/books";
import type { Network } from "@fortune402/shared";
import { OrderForm, type Offer } from "@/components/OrderForm";
import { Footer, Masthead } from "@/components/Shell";
import { DemoSteps } from "@/components/Tips";
import { agentGet } from "@/lib/agent-call";
import { DEFAULT_WINDOW, getBoard, isAccountId, parseNetwork, parseWindow } from "@/lib/data";
import { ORDER_NETWORKS, exactAmount, obj, str } from "@/lib/paid";

export const dynamic = "force-dynamic";
// The agent sits behind a tunnel and may take a while to answer.
export const maxDuration = 60;

export const metadata: Metadata = {
  title: "Order a review · Fortune 402",
  description: "Order a limited-scope review of any Hedera account, paid once over x402.",
};

type Search = Promise<Record<string, string | string[] | undefined>>;

/** Where the board's "All" window starts on a network: the earliest time anything is indexed from. */
async function allStart(network: Network, watermark: string | null): Promise<string | null> {
  if (!watermark) return null;
  const board = await getBoard(network, DEFAULT_WINDOW);
  const first = board.facilitators.map((f) => f.indexedSince).sort(compareTs)[0];
  return first ? windowStarts(watermark, first).all : null;
}

export default async function OrderPage({ searchParams }: { searchParams: Search }) {
  const [params, health] = await Promise.all([searchParams, agentGet("/health")]);
  const reachable = health.status === 200 && health.body !== null;
  const networks = obj(health.body?.networks) ?? {};

  const offers: Offer[] = await Promise.all(
    ORDER_NETWORKS.map(async (network) => {
      const n = obj(networks[network]);
      const watermark = str(n?.watermark);
      return {
        network,
        served: n !== null,
        asset: str(n?.asset),
        priceRaw: str(n?.price_raw),
        watermark,
        hackStart: HACK_START,
        allStart: n ? await allStart(network, watermark) : null,
      };
    }),
  );

  const served = offers.filter((o) => o.served);
  const asked = parseNetwork(params.network);
  // A link may ask for a network the agent does not serve; the form then shows it, disabled
  // to order on, instead of quietly ordering somewhere else.
  const network = asked ?? served[0]?.network ?? "testnet";
  const rawSubject = typeof params.subject === "string" ? params.subject.trim() : "";
  const subject = isAccountId(rawSubject) ? rawSubject : "";
  const window = parseWindow(params.window) ?? DEFAULT_WINDOW;
  const first = served[0];
  const price = first?.asset && first.priceRaw ? exactAmount(first.network, first.asset, first.priceRaw) : null;

  return (
    <div className="wrap">
      <Masthead small>
        The Certified Public Agent sells one thing: a limited-scope review of a Hedera account, paid once over x402.
      </Masthead>
      <DemoSteps step={2} />

      <div className="headline">
        <h1>Order a review</h1>
        <p>
          {price ? `${price} per report. ` : ""}Ask for a quote, pay it from a script or an agent, and get a report
          of what the ledger shows about the account: what it received, from whom, and which of that was set aside
          as related-party or self-test.
        </p>
      </div>

      <div className="grid">
        <main>
          {!reachable && (
            <div className="card">
              <h2>The report service is not reachable right now</h2>
              <p>
                This page could not read the agent&rsquo;s health, so it cannot show the price or say which
                networks are served. You can still ask for a quote; if the agent is still away the page will say
                so, and nothing is ordered.
              </p>
            </div>
          )}
          <OrderForm offers={offers} reachable={reachable} initial={{ network, subject, window }} />
        </main>

        <aside>
          <section className="card">
            <h2>What the report holds</h2>
            <ul className="plain">
              <li>Totals per category, in HBAR and USDC: service receipts, related-party, inputs, network fees.</li>
              <li>Every paying account, with its creator and the rule, if any, that links it to the subject.</li>
              <li>The evidence behind each link: the creation transactions, on HashScan.</li>
              <li>Coverage and limits, and a SHA-256 of the whole report.</li>
            </ul>
            <p className="note">
              It is a review of what is visible on the ledger. An account is &ldquo;reviewed&rdquo; or
              &ldquo;unreviewed&rdquo;; there is no pass mark, and buying a report never changes rank or bucket.
            </p>
          </section>

          <section className="card">
            <h2>How the sale works</h2>
            <ul className="plain">
              <li>The price is fixed when the quote is made and the quote lasts 15 minutes.</li>
              <li>Payment is one x402 transfer to the agent&rsquo;s account. The facilitator pays the network fee.</li>
              <li>If the report cannot be built within 10 minutes of payment, the payment is sent back.</li>
              <li>
                Every receipt and refund is an entry in <Link href="/cpa">the agent&rsquo;s own books</Link>.
              </li>
            </ul>
          </section>
        </aside>
      </div>

      <Footer />
    </div>
  );
}
