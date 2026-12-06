import { BoardLoading } from "@/components/BoardLoading";

// The board's loading screen as a route segment, so a link from Order or Books can show it at once.
// The route group keeps it off every other page: "/" is unchanged.
export default function Loading() {
  return <BoardLoading />;
}
