import type { Metadata } from "next";
import Link from "next/link";
import { HACK_START } from "@fortune402/books";
import { OrderTracker } from "@/components/OrderTracker";
import { Masthead } from "@/components/Shell";
import { DemoSteps, QuestMark } from "@/components/Tips";
import { ORDER_ID } from "@/lib/paid";

// The order itself is read in the browser, because only the browser holds its secret.
export const metadata: Metadata = {
  title: "Your order · Fortune 402",
  // The address of this page carries a secret after the "#"; keep it out of search results
  // and out of the Referer header of anything the page links to.
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function OrderStatusPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const valid = ORDER_ID.test(id);

  return (
    <div className="wrap">
      <QuestMark done="quote" place="pay" />
      <Masthead title="Pay" aside={<DemoSteps step={1} />}>
        One x402 transfer pays for the report
      </Masthead>

      {valid ? (
        <OrderTracker id={id} hackStart={HACK_START} />
      ) : (
        <div className="card">
          <h2>That is not an order</h2>
          <p>An order id looks like ord_ followed by 32 characters. Check the address, or ask for a new quote.</p>
          <p>
            <Link className="btn" href="/order">
              Order a review
            </Link>
          </p>
        </div>
      )}

    </div>
  );
}
