import { DEFAULT_WINDOW, dataFor, isAccountId, parseNetwork, parseScenario, parseWindow } from "@/lib/data";

// Read-only JSON for the phone drawer on the board. Same data as the account page.
export async function GET(
  request: Request,
  { params }: { params: Promise<{ network: string; account: string }> },
) {
  const { network: rawNetwork, account } = await params;
  const network = parseNetwork(rawNetwork);
  const accountId = decodeURIComponent(account);
  if (!network || !isAccountId(accountId)) {
    return Response.json({ error: "not found" }, { status: 404 });
  }
  const search = new URL(request.url).searchParams;
  const window = parseWindow(search.get("window")) ?? DEFAULT_WINDOW;
  const view = await dataFor(parseScenario(search.get("data"))).getAccount(network, accountId, window);
  if (!view) return Response.json({ error: "not found" }, { status: 404 });
  return Response.json(view);
}
