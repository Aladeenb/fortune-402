import Link from "next/link";
import { Footer, Masthead } from "@/components/Shell";

export default function NotFound() {
  return (
    <div className="wrap">
      <Masthead small>Nothing indexed at this address.</Masthead>
      <div className="card">
        <p>
          This account has no x402 settlements in our data on that network, or the address is not a Hedera account
          id.
        </p>
        <p>
          <Link className="btn" href="/">
            ← Board
          </Link>
        </p>
      </div>
      <Footer />
    </div>
  );
}
