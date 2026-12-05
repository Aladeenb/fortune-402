import type { Metadata } from "next";
import Link from "next/link";
import { PrivateReport } from "@/components/PrivateReport";
import { ReportView } from "@/components/ReportView";
import { Footer, Masthead } from "@/components/Shell";
import { DemoEnd, DemoSteps } from "@/components/Tips";
import { agentGet } from "@/lib/agent-call";
import { REPORT_ID, obj, str } from "@/lib/paid";

export const dynamic = "force-dynamic";
// The agent sits behind a tunnel and may take a while to answer.
export const maxDuration = 60;

interface Props {
  params: Promise<{ id: string }>;
}

// A public report is read here, on the server, with no secret. A private one answers 404
// to that, and the browser then tries again with the secret it holds.
const read = (id: string) => agentGet(`/reports/${id}`, "?envelope");

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const base: Metadata = {
    title: "Limited-scope review · Fortune 402",
    // A private report's address carries a secret after the "#".
    referrer: "no-referrer",
  };
  if (!REPORT_ID.test(id)) return base;
  const report = obj((await read(id)).body?.report);
  const subject = str(report?.subject);
  return subject
    ? { ...base, title: `Limited-scope review of ${subject} · Fortune 402` }
    : { ...base, robots: { index: false, follow: false } };
}

export default async function ReportPage({ params }: Props) {
  const { id } = await params;
  const valid = REPORT_ID.test(id);
  const answer = valid ? await read(id) : null;
  const report = answer?.status === 200 ? obj(answer.body?.report) : null;

  return (
    <div className="wrap">
      <Masthead small>
        A report by the Certified Public Agent: what the ledger shows about one account, by published rules.
      </Masthead>
      <DemoSteps step={3} />

      <div className="bar">
        <Link className="btn" href="/">
          ← Board
        </Link>
        <Link className="btn" href="/cpa">
          The agent&rsquo;s books
        </Link>
      </div>

      <main>
        {!valid ? (
          <div className="card">
            <h2>That is not a report</h2>
            <p>A report id looks like rpt_ followed by 32 characters. Check the address.</p>
          </div>
        ) : report ? (
          <>
            <ReportView report={report} visibility={str(answer?.body?.visibility)} hcs={obj(answer?.body?.hcs)} />
            <DemoEnd reportId={id} />
          </>
        ) : answer && answer.status !== 404 ? (
          <div className="card">
            <h2>The report service is not reachable right now</h2>
            <p>
              The report could not be read. It is stored by the agent and nothing is lost. Reload this page in a
              minute.
            </p>
          </div>
        ) : (
          <PrivateReport id={id} />
        )}
      </main>

      <Footer>
        <p>
          A limited-scope review covers transfers visible on the ledger in one window. It cannot see who owns an
          account or whether work was delivered. An account is &ldquo;reviewed&rdquo; or &ldquo;unreviewed&rdquo;;
          there is no other result.
        </p>
      </Footer>
    </div>
  );
}
