import Link from "next/link";
import { Masthead } from "@/components/Shell";

export default function NotFound() {
  return (
    <div className="wrap">
      <Masthead title="Nothing here">Nothing is indexed at this address</Masthead>
      <main>
        <div className="card empty">
          <p>
            This account has no x402 settlements in our data on that network, or the address is not a Hedera account
            id.
          </p>
          <div className="actions">
            <Link className="btn primary" href="/">
              ← Board
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
}
