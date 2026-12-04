import { DEFAULT_WINDOW, getAccount, isAccountId, parseNetwork, parseWindow } from "@/lib/data";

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
  const result = await getAccount(network, accountId, window);
  if (result.status === "disconnected") {
    return Response.json({ error: "no data source is connected" }, { status: 503 });
  }
  if (result.status === "not_found") return Response.json({ error: "not found" }, { status: 404 });
  return Response.json(result.view);
}
