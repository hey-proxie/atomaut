import { act, cleanup, render } from "@testing-library/react";

import { pageReportOf } from "../../../src/ticket-mode/page-reports/page-reports.ts";
import type { PageReport } from "../../../src/ticket-mode/page-reports/page-reports.types.ts";
import { standFetch } from "../../test/fixtures.ts";
import type { InstanceAnswers, Stand } from "../../test/fixtures.types.ts";
import { HERE, queueOf } from "../../test/fixtures/stand-defaults.ts";
import type { Fetch } from "../api/request.types.ts";
import type { QueueView } from "../api/types.ts";
import type { Page } from "../shell/routes.types.ts";
import { ShellFrame } from "../shell/ShellFrame.tsx";
import { ShellProvider } from "../shell/ShellProvider.tsx";
import { KEPT_REPORT } from "./kept-report.ts";
import { BACK_AFTER_MS, SLOW_AFTER_MS } from "./update-model.ts";
import type { UpdateInfo } from "./update-model.types.ts";
import type { Answer, AnswerBox, SentReport } from "./use-update-report.types.ts";

/**
 * The page left open across an update reports what it showed (HEY-22): the shell's queue poll of a stand-in instance fails, the shell shows Updating, then Back, and the page sends one report to its own service,
 * `POST /api/page-reports`, which the stand-in answers as the test says. The clock is the test's.
 */
const NORMAL: UpdateInfo = { version: "v0.323.0", note: null, next: "v0.324.0" };
const BACK: UpdateInfo = { version: "v0.324.0", note: null, next: null };
const REPORTS = "/api/page-reports";

beforeEach(() => {
  history.replaceState(null, "", "/tickets");
  rstest.useFakeTimers({ now: Date.UTC(2026, 9, 27, 0, 11, 0) });
});
afterEach(() => {
  rstest.useRealTimers();
});

const advance = (ms: number) => act(async () => { await rstest.advanceTimersByTimeAsync(ms); });

const stored: Answer = () => Response.json({ stored: true }, { status: 200, headers: { "Content-Type": "application/json" } });
const refused = (status: number): Answer => () => Response.json({ error: "no" }, { status, headers: { "Content-Type": "application/json" } });
const down: Answer = () => { throw new TypeError("Failed to fetch"); };

/** The page's way to the instance, up on `update` at first: `stop` takes it down, and `startOn` brings it back on another version. */
function linkOf(update: UpdateInfo) {
  const state = { down: false, update };
  return { stop: () => { state.down = true; }, startOn: (next: UpdateInfo) => { state.down = false; state.update = next; }, update: () => state.update, failure: () => (state.down ? { status: 503, error: "service unavailable" } : undefined) };
}

type Link = ReturnType<typeof linkOf>;

/**
 * A fetch over the instance `link` reaches, that records each report the page sends, with how it was sent, and answers it as the answer box says; every other call goes to the stand-in instance.
 * @param link the page's way to the instance, which can be taken down
 * @param answerBox the answer the service gives to each report, which a test can change
 */
function service(link: Link, answerBox?: AnswerBox) {
  const answer: AnswerBox = answerBox ?? { current: stored };
  const answers: InstanceAnswers = {
    get queue() { return { ...queueOf("running", "running"), update: link.update() } as unknown as QueueView; },
    get queueFails() { return link.failure(); },
  };
  const stand: Stand = { connections: [HERE], instances: { here: answers } };
  const instance = standFetch(stand);
  const sent: SentReport[] = [];
  const fetchWith = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) !== REPORTS) return instance(input, init);
    sent.push({ report: JSON.parse(String(init?.body)), init: init ?? {}, at: Date.now() });
    return answer.current();
  }) as Fetch;
  return { fetchWith, sent, answer };
}

type Service = ReturnType<typeof service>;

/** The page `page` left open over `served`, and its `link` goes down: the next poll finds it. */
async function leftOpenAndDown(served: Service, link: Link, page: Page = "tickets") {
  const opened = await pageLeftOpen(served, page);
  link.stop();
  await advance(5000);
  return opened;
}

/** The shell on `page` over `served`, resolved once the first queue read is in. */
async function pageLeftOpen(served: Service, page: Page = "tickets") {
  const reload = rstest.fn();
  render(
    <ShellProvider fetchWith={served.fetchWith} reload={reload}>
      <ShellFrame page={page}>
        <p>The page</p>
      </ShellFrame>
    </ShellProvider>,
  );
  await advance(0);
  return { reload };
}

const kept = (): unknown => JSON.parse(sessionStorage.getItem(KEPT_REPORT) ?? "null");

describe("a page left open reports Updating, then Back", () => {
  it("sends one report when it shows Back, naming the page, the move and the times it began Updating and showed Back, and none while it is Updating", async () => {
    const link = linkOf(NORMAL);
    const served = service(link);
    await leftOpenAndDown(served, link);
    const began = Date.now() - 5000;
    await advance(20_000);
    expect(served.sent).toEqual([]);
    link.startOn(BACK);
    await advance(5000);
    expect(served.sent).toHaveLength(1);
    const { report } = served.sent[0];
    expect(report).toMatchObject({ connection: "here", page: "Tickets", from: "v0.323.0", to: "v0.324.0", views: ["updating", "back"], slowAt: null });
    expect(typeof (report as PageReport).id).toBe("string");
    expect((report as PageReport).updatingAt).toBeGreaterThanOrEqual(began);
    expect((report as PageReport).backAt).toBeGreaterThan((report as PageReport).updatingAt ?? Infinity);
    expect(pageReportOf(report)).toEqual(report);
  });

  it("sends it to the service's own address at the root, as a POST with a JSON body, and with keepalive so it outlives the reload", async () => {
    const link = linkOf(NORMAL);
    const served = service(link);
    await leftOpenAndDown(served, link);
    link.startOn(BACK);
    await advance(5000);
    expect(served.sent[0].init).toMatchObject({ method: "POST", keepalive: true, headers: { "Content-Type": "application/json" } });
  });

  it("sends it before the page reloads itself, which it does BACK_AFTER_MS after Back, and sends no second report from the page that reloads", async () => {
    const link = linkOf(NORMAL);
    const served = service(link);
    const { reload } = await leftOpenAndDown(served, link);
    link.startOn(BACK);
    await advance(5000);
    expect(served.sent).toHaveLength(1);
    expect(reload).not.toHaveBeenCalled();
    await advance(BACK_AFTER_MS);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(served.sent).toHaveLength(1);
  });

  it("names the page it is on, as a person reads it", async () => {
    const link = linkOf(NORMAL);
    const served = service(link);
    await leftOpenAndDown(served, link, "run");
    link.startOn(BACK);
    await advance(5000);
    expect(served.sent[0].report).toMatchObject({ page: "Run detail" });
  });

  it("is a page whose Slow screen showed, when the board was down for a minute, and its report says Slow", async () => {
    const link = linkOf(NORMAL);
    const served = service(link);
    await leftOpenAndDown(served, link);
    await advance(SLOW_AFTER_MS);
    link.startOn(BACK);
    await advance(5000);
    expect(served.sent).toHaveLength(1);
    const report = served.sent[0].report as PageReport;
    expect(report.views).toEqual(["updating", "slow", "back"]);
    expect(report.slowAt).toBeGreaterThan(report.updatingAt ?? Infinity);
    expect(report.slowAt).toBeLessThan(report.backAt);
  });
});

describe("a page that never reaches Back leaves no record", () => {
  it("sends nothing when it is closed while Updating, and keeps nothing for the next page", async () => {
    const link = linkOf(NORMAL);
    const served = service(link);
    await leftOpenAndDown(served, link);
    await advance(30_000);
    cleanup();
    await advance(10_000);
    expect(served.sent).toEqual([]);
    expect(sessionStorage.getItem(KEPT_REPORT)).toBeNull();
  });

  it("sends nothing when the board comes back on the version it had", async () => {
    const link = linkOf(NORMAL);
    const served = service(link);
    await leftOpenAndDown(served, link);
    link.startOn({ version: "v0.323.0", note: null, next: null });
    await advance(10_000);
    expect(served.sent).toEqual([]);
  });
});

describe("a page that saw no Updating before Back", () => {
  it("reports Back alone, when the version it read changed in an outage that gave no reason to think an update was under way", async () => {
    const link = linkOf({ version: "v0.323.0", note: null, next: null });
    const served = service(link);
    await leftOpenAndDown(served, link);
    link.startOn(BACK);
    await advance(5000);
    expect(served.sent).toHaveLength(1);
    expect(served.sent[0].report).toMatchObject({ views: ["back"], from: null, updatingAt: null, to: "v0.324.0" });
  });
});

describe("the record is sent although the board was down", () => {
  it("keeps the report in the tab when the service does not answer it, and sends it from the page that loads next, then forgets it once the service has", async () => {
    const link = linkOf(NORMAL);
    const served = service(link, { current: down });
    await leftOpenAndDown(served, link);
    link.startOn(BACK);
    await advance(5000);
    expect(served.sent).toHaveLength(1);
    const first = served.sent[0].report;
    expect(kept()).toEqual(first);
    cleanup();
    served.answer.current = stored;
    await pageLeftOpen(served);
    expect(served.sent).toHaveLength(2);
    expect(served.sent[1].report).toEqual(first);
    expect(served.sent[1].init).toMatchObject({ method: "POST", keepalive: true });
    expect(kept()).toBeNull();
  });

  it.each([401, 500, 503])("keeps a report the service answered %s, which is not a verdict on the report: its own failure, or a page that is not paired", async (status) => {
    const link = linkOf(NORMAL);
    const served = service(link, { current: refused(status) });
    await leftOpenAndDown(served, link);
    link.startOn(BACK);
    await advance(5000);
    expect(kept()).toEqual(served.sent[0].report);
  });

  it("forgets a report the service refuses as malformed, since a resend would be refused again", async () => {
    const link = linkOf(NORMAL);
    const served = service(link, { current: refused(400) });
    await leftOpenAndDown(served, link);
    link.startOn(BACK);
    await advance(5000);
    expect(served.sent).toHaveLength(1);
    expect(kept()).toBeNull();
    cleanup();
    await pageLeftOpen(served);
    expect(served.sent).toHaveLength(1);
  });

  it("forgets a report the service stored, so the next page sends nothing", async () => {
    const link = linkOf(NORMAL);
    const served = service(link);
    await leftOpenAndDown(served, link);
    link.startOn(BACK);
    await advance(5000);
    expect(kept()).toBeNull();
    cleanup();
    await pageLeftOpen(served);
    expect(served.sent).toHaveLength(1);
  });

  it("writes nothing to the tab, when the page was never updated and kept nothing", async () => {
    const removed = rstest.spyOn(sessionStorage, "removeItem");
    const served = service(linkOf(NORMAL));
    await pageLeftOpen(served);
    expect(removed).not.toHaveBeenCalled();
    expect(served.sent).toEqual([]);
    removed.mockRestore();
  });

  it("sends once, and does not send what it kept that is not a report", async () => {
    sessionStorage.setItem(KEPT_REPORT, JSON.stringify({ id: "x", ticket: "the text of a ticket" }));
    const served = service(linkOf(NORMAL));
    await pageLeftOpen(served);
    expect(served.sent).toEqual([]);
    expect(sessionStorage.getItem(KEPT_REPORT)).toBeNull();
    sessionStorage.setItem(KEPT_REPORT, "{not json");
    cleanup();
    await pageLeftOpen(served);
    expect(served.sent).toEqual([]);
    expect(sessionStorage.getItem(KEPT_REPORT)).toBeNull();
  });
});
