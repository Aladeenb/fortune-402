import { describe, expect, it } from "vitest";
import { agoText } from "@/lib/format";

// 2026-12-06 14:00:00 UTC
const NOW = Date.UTC(2026, 11, 6, 14, 0, 0);
const ts = (secondsBefore: number) => `${NOW / 1000 - secondsBefore}.000000000`;

describe("agoText", () => {
  it("says just now under 45 seconds", () => {
    expect(agoText(ts(0), NOW)).toBe("just now");
    expect(agoText(ts(44), NOW)).toBe("just now");
  });

  it("counts minutes under an hour", () => {
    expect(agoText(ts(60), NOW)).toBe("1 min ago");
    expect(agoText(ts(59 * 60), NOW)).toBe("59 min ago");
  });

  it("counts hours, with minutes under three hours", () => {
    expect(agoText(ts(65 * 60), NOW)).toBe("1 h 5 min ago");
    expect(agoText(ts(2 * 3600), NOW)).toBe("2 h ago");
    expect(agoText(ts(7 * 3600 + 600), NOW)).toBe("7 h ago");
  });

  it("gives the date after a day, and for a time in the future", () => {
    expect(agoText(ts(25 * 3600), NOW)).toBe("Dec 5 13:00 UTC");
    expect(agoText(ts(-3600), NOW)).toBe("Dec 6 15:00 UTC");
  });

  it("says unknown for a bad timestamp", () => {
    expect(agoText("nope", NOW)).toBe("unknown");
  });
});
