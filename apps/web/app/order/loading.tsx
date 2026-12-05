import { Reading } from "@/components/BoardLoading";
import { Masthead } from "@/components/Shell";

/** While the order page asks the agent for its price and networks: the form as a skeleton. */
export default function OrderLoading() {
  return (
    <div className="wrap">
      <Masthead title="Order a review">One payment, one report on any Hedera account</Masthead>
      <div className="grid">
        <main>
          <div className="card loading-board" aria-busy="true">
            {[60, 140, 90].map((label, i) => (
              <div key={i} style={{ marginBottom: 26 }}>
                <span className="sk" style={{ width: label, marginBottom: 12 }} />
                <span className="sk" style={{ height: 44 }} />
              </div>
            ))}
            <span className="sk-row">
              <span className="sk" style={{ width: 150, height: 44 }} />
              <span className="sk" style={{ width: 90 }} />
            </span>
            <Reading label="Asking the agent for its price" />
          </div>
        </main>
        <aside>
          <span className="sk" style={{ height: 240, borderRadius: 16 }} />
        </aside>
      </div>
    </div>
  );
}
