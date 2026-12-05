import type { Metadata } from "next";
import { HACK_START, windowStarts } from "@fortune402/books";
import type { Network } from "@fortune402/shared";
import { OrderForm, type Offer } from "@/components/OrderForm";
import { Info } from "@/components/Info";
import { Masthead } from "@/components/Shell";
import { Ticks } from "@/components/Ticks";
import { DemoSteps } from "@/components/Tips";
import { agentGet } from "@/lib/agent-call";
import { DEFAULT_WINDOW, getIndexedSince, isAccountId, parseNetwork, parseWindow } from "@/lib/data";
import { ORDER_NETWORKS, obj, str } from "@/lib/paid";

export const dynamic = "force-dynamic";
// The agent sits behind a tunnel and may take a while to answer.
export const maxDuration = 60;

export const metadata: Metadata = {
  title: "Order a review · Fortune 402",
  description: "Order a limited-scope review of any Hedera account, paid once over x402.",
};

type Search = Promise<Record<string, string | string[] | undefined>>;

export default async function OrderPage({ searchParams }: { searchParams: Search }) {
  // The agent sits behind a tunnel; the coverage dates come from the database. Ask both at once.
  const [params, health, indexedSince] = await Promise.all([
    searchParams,
    agentGet("/health"),
    Promise.all(ORDER_NETWORKS.map((network) => getIndexedSince(network))),
  ]);
  const reachable = health.status === 200 && health.body !== null;
  const networks = obj(health.body?.networks) ?? {};

  const offers: Offer[] = ORDER_NETWORKS.map((network, i) => {
    const n = obj(networks[network]);
    const watermark = str(n?.watermark);
    const since = indexedSince[i];
    return {
      network,
      served: n !== null,
      asset: str(n?.asset),
      priceRaw: str(n?.price_raw),
      watermark,
      hackStart: HACK_START,
      // The board's "All" window starts where indexing starts.
      allStart: n && watermark && since ? windowStarts(watermark, since).all : null,
    };
  });

  const served = offers.filter((o) => o.served);
  const asked = parseNetwork(params.network);
  // A link may ask for a network the agent does not serve; the form then shows it, disabled
  // to order on, instead of quietly ordering somewhere else.
  const network = asked ?? served[0]?.network ?? "testnet";
  const rawSubject = typeof params.subject === "string" ? params.subject.trim() : "";
  const subject = isAccountId(rawSubject) ? rawSubject : "";
  const window = parseWindow(params.window) ?? DEFAULT_WINDOW;

  return (
    <div className="wrap">
      <Masthead title="Order a review" aside={<DemoSteps step={1} />}>
        One payment, one report on any Hedera account
      </Masthead>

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
            <h2>In the report</h2>
            <Ticks items={["Totals in HBAR and USDC", "Every payer and its creator", "Evidence on HashScan", "SHA-256 of the report"]} />
          </section>

          <section className="card">
            <h2>How it works</h2>
            <ol className="numbered">
              <li>Quote fixes the price</li>
              <li>One x402 transfer</li>
              <li>Report within 10 minutes</li>
              <li>
                <Info label="Refunds" content="If the report cannot be built within 10 minutes of payment, the payment is sent back. Every receipt and refund is in the agent's books.">Refunded if late</Info>
              </li>
            </ol>
          </section>
        </aside>
      </div>

    </div>
  );
}
