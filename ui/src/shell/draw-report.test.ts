import { drawReportOf, isDrawOver } from "./draw-report.ts";

const watched = { kind: "first-load", skeleton: true, hidden: false, missed: false } as const;

describe("what a page reports of its draw", () => {
  it("names the page, the kind, the time to the millisecond and whether a skeleton showed", () => {
    expect(drawReportOf(watched, "Plugins", 640)).toEqual({ page: "Plugins", kind: "first-load", ms: 640, skeleton: true });
    expect(drawReportOf({ kind: "navigation", skeleton: false, hidden: false, missed: false }, "Runs", 119.6)).toEqual({ page: "Runs", kind: "navigation", ms: 120, skeleton: false });
  });

  it("reports a navigation that showed a skeleton over a read the tab had not kept as a first load, and any other draw as it was watched (HEY-215)", () => {
    const navigated = { kind: "navigation", skeleton: true, hidden: false, missed: true } as const;
    expect(drawReportOf(navigated, "Lessons", 300)).toEqual({ page: "Lessons", kind: "first-load", ms: 300, skeleton: true });
    expect(drawReportOf({ ...navigated, missed: false }, "Lessons", 300)).toEqual({ page: "Lessons", kind: "navigation", ms: 300, skeleton: true });
    expect(drawReportOf({ ...navigated, skeleton: false }, "Runs", 300)).toEqual({ page: "Runs", kind: "navigation", ms: 300, skeleton: false });
    expect(drawReportOf({ ...watched, missed: true }, "Plugins", 300)).toMatchObject({ kind: "first-load" });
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
