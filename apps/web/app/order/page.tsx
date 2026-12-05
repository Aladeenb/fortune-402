import type { Metadata } from "next";
import { HACK_START, compareTs, windowStarts } from "@fortune402/books";
import type { Network } from "@fortune402/shared";
import { OrderForm, type Offer } from "@/components/OrderForm";
import { Info } from "@/components/Info";
import { Masthead } from "@/components/Shell";
import { Ticks } from "@/components/Ticks";
import { DemoSteps } from "@/components/Tips";
import { agentGet } from "@/lib/agent-call";
import { DEFAULT_WINDOW, getBoard, isAccountId, parseNetwork, parseWindow } from "@/lib/data";
import { ORDER_NETWORKS, obj, str } from "@/lib/paid";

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
                Late? <Info label="Refunds" content="If the report cannot be built within 10 minutes of payment, the payment is sent back. Every receipt and refund is in the agent's books.">Refunded</Info>
              </li>
            </ol>
          </section>
        </aside>
      </div>

    </div>
  );
}
