import { drawReportOf, isDrawOver } from "./draw-report.ts";

const watched = { kind: "first-load", skeleton: true, hidden: false } as const;

describe("what a page reports of its draw", () => {
  it("names the page, the kind, the time to the millisecond and whether a skeleton showed", () => {
    expect(drawReportOf(watched, "Plugins", 640)).toEqual({ page: "Plugins", kind: "first-load", ms: 640, skeleton: true });
    expect(drawReportOf({ kind: "navigation", skeleton: false, hidden: false }, "Runs", 119.6)).toEqual({ page: "Runs", kind: "navigation", ms: 120, skeleton: false });
  });

  it("states no time longer than 30 s", () => {
    expect(drawReportOf(watched, "Plugins", 45_000)).toEqual({ page: "Plugins", kind: "first-load", ms: 30_000, skeleton: true });
  });

  it("reports nothing for a tab that was hidden before it drew", () => {
    expect(drawReportOf({ ...watched, hidden: true }, "Plugins", 640)).toBeNull();
  });

  it("is over once nothing is loading, or at 30 s whatever is", () => {
    const idle = { busy: () => false };
    const loading = { busy: () => true };
    expect([isDrawOver(idle, 10), isDrawOver(loading, 29_999), isDrawOver(loading, 30_000)]).toEqual([true, false, true]);
  });
});
