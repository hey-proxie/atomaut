import { pageReportOf, PAGE_NAMES } from "../../../src/ticket-mode/page-reports/page-reports.ts";
import { TITLES } from "../shell/routes.ts";
import type { Page } from "../shell/routes.types.ts";
import { IDLE_WATCH, pageNameOf, reportAfter, type Watch, type Watched } from "./update-report.ts";
import { NO_UPDATE, type UpdateView } from "./update-model.ts";

const UPDATING: UpdateView = { kind: "updating", release: "normal", from: "v0.323.0", to: "v0.324.0", slow: false };
const SLOW: UpdateView = { ...UPDATING, slow: true } as UpdateView;
const BACK: UpdateView = { kind: "back", to: "v0.324.0", release: "normal" };

/** What watching `views` comes to: the watch at the end, every report made on the way (null where a view made none), and the last report made. */
type Seen = Readonly<{ watch: Watch; reports: readonly Watched["report"][]; report: Watched["report"] }>;

/** The views `views` seen at the times `times`, from nothing, on the page `page`. */
function seen(views: readonly UpdateView[], times: readonly number[], page: Page = "tickets"): Seen {
  const newId = idsOf();
  const steps = views.reduce<Watched[]>((done, view, index) => [...done, reportAfter(done.at(-1)?.watch ?? IDLE_WATCH, view, { page, connection: "local", newId, at: times[index] })], []);
  const reports = steps.map((step) => step.report);
  return { watch: steps.at(-1)?.watch ?? IDLE_WATCH, reports, report: reports.findLast((report) => report !== null) ?? null };
}

/** A way to make ids a test can read: `id-1`, `id-2`, and so on. */
const idsOf = (): (() => string) => {
  let made = 0;
  return () => `id-${(made += 1)}`;
};

describe("reportAfter: Updating, then Back", () => {
  it("makes one report at Back, naming the page, the move and the times the page began Updating and showed Back", () => {
    const { reports } = seen([UPDATING, UPDATING, BACK], [1_000, 6_000, 20_000]);
    expect(reports).toEqual([null, null, { id: "id-1", connection: "local", page: "Tickets", from: "v0.323.0", to: "v0.324.0", views: ["updating", "back"], updatingAt: 1_000, slowAt: null, backAt: 20_000 }]);
  });

  it("is a report the service takes", () => {
    const { report } = seen([UPDATING, BACK], [1_000, 20_000]);
    expect(pageReportOf(report)).toEqual(report);
  });

  it("names the version the page read after the update, which is the one the instance runs, as `to`", () => {
    const { report } = seen([UPDATING, { ...BACK, to: "v0.325.0" }], [1_000, 20_000]);
    expect(report).toMatchObject({ from: "v0.323.0", to: "v0.325.0" });
  });

  it("says a breaking release's page the same way: the report is views and versions, not the release kind", () => {
    const breaking: UpdateView = { kind: "updating", release: "breaking", from: "v0.323.0", to: "v0.324.0", slow: false };
    const { report } = seen([breaking, { kind: "back", to: "v0.324.0", release: "breaking" }], [1_000, 20_000]);
    expect(report).toMatchObject({ views: ["updating", "back"], from: "v0.323.0", to: "v0.324.0" });
    expect(Object.keys(report ?? {}).sort()).toEqual(["backAt", "connection", "from", "id", "page", "slowAt", "to", "updatingAt", "views"]);
  });
});

describe("reportAfter: a slow restart", () => {
  it("records Slow once, at the time it was first shown, and Updating, Slow and Back as the views", () => {
    const { report } = seen([UPDATING, SLOW, SLOW, BACK], [1_000, 61_000, 66_000, 80_000]);
    expect(report).toMatchObject({ views: ["updating", "slow", "back"], updatingAt: 1_000, slowAt: 61_000, backAt: 80_000 });
  });

  it("is a report the service takes", () => {
    const { report } = seen([UPDATING, SLOW, BACK], [1_000, 61_000, 80_000]);
    expect(pageReportOf(report)).toEqual(report);
  });
});

describe("reportAfter: a page that does not reach Back leaves no record", () => {
  it("makes none while Updating, and none when the page is closed there: nothing was made for the page to send", () => {
    const closed = seen([UPDATING, SLOW], [1_000, 61_000]);
    expect(closed.reports).toEqual([null, null]);
    expect(closed.watch.kind).toBe("updating");
  });

  it("drops what it watched when the outage ends on the version it began on, and makes none", () => {
    const { reports, watch } = seen([UPDATING, SLOW, NO_UPDATE], [1_000, 61_000, 70_000]);
    expect(reports).toEqual([null, null, null]);
    expect(watch).toEqual(IDLE_WATCH);
  });

  it("starts again with an id of its own when Updating comes back after a quiet end, and reports that update", () => {
    const { reports } = seen([UPDATING, NO_UPDATE, UPDATING, BACK], [1_000, 5_000, 9_000, 20_000]);
    expect(reports.at(-1)).toMatchObject({ id: "id-2", updatingAt: 9_000, backAt: 20_000 });
  });
});

describe("reportAfter: a Back the page did not see begin", () => {
  it("is reported as Back alone, with no Updating time and no from, which says Updating was not shown", () => {
    const { report } = seen([BACK], [20_000]);
    expect(report).toEqual({ id: "id-1", connection: "local", page: "Tickets", from: null, to: "v0.324.0", views: ["back"], updatingAt: null, slowAt: null, backAt: 20_000 });
    expect(pageReportOf(report)).toEqual(report);
  });
});

describe("reportAfter: Back is reported once", () => {
  it("makes no second report while Back stays on screen until the page reloads, however often the view is read", () => {
    const { reports } = seen([UPDATING, BACK, BACK, BACK], [1_000, 20_000, 21_000, 22_000]);
    expect(reports.filter((report) => report !== null)).toHaveLength(1);
  });

  it("reports the next update's Back as a new report, with a new id, when a new outage follows", () => {
    const { reports } = seen([UPDATING, BACK, UPDATING, BACK], [1_000, 20_000, 30_000, 40_000]);
    expect(reports.filter((report) => report !== null).map((report) => report?.id)).toEqual(["id-1", "id-2"]);
  });
});

describe("reportAfter: times never run backwards", () => {
  it("keeps Slow and Back no earlier than Updating when the clock was set back through the outage", () => {
    const { report } = seen([UPDATING, SLOW, BACK], [50_000, 10_000, 5_000]);
    expect(report).toMatchObject({ updatingAt: 50_000, slowAt: 50_000, backAt: 50_000 });
    expect(pageReportOf(report)).toEqual(report);
  });
});

describe("pageNameOf: the page as a person reads it", () => {
  const PAGES = Object.keys(TITLES) as Page[];

  it("is the page's title without the board's name, and is a name the service takes, for every page the board has", () => {
    for (const page of PAGES) expect(PAGE_NAMES as readonly string[]).toContain(pageNameOf(page));
    expect(pageNameOf("tickets")).toBe("Tickets");
    expect(pageNameOf("models")).toBe("Settings, Models");
    expect(pageNameOf("run")).toBe("Run detail");
  });

  it("leaves no name the service takes without a page of the board", () => {
    expect([...PAGES.map(pageNameOf)].sort()).toEqual([...PAGE_NAMES].sort());
  });
});
