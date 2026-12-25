/**
 * The page's one report of its draw (HEY-30). The watch `Shell.astro`'s script keeps is a stand-in here, so a test says when the page is loading; the script's own rule is held in Chromium
 * (`test/draws/draw-report.page.test.ts`). The clock is the test's.
 */
import { act, cleanup, renderHook } from "@testing-library/react";
import type { PageDraw } from "../../../src/ticket-mode/page-reports/page-draws.types.ts";
import type { Client } from "../api/client.ts";
import { forgetMisses, readCached } from "../api/session-cache.ts";
import type { DrawWatch } from "./draw-report.types.ts";
import { useDrawReport } from "./use-draw-report.ts";

beforeEach(() => {
  rstest.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"] });
});
afterEach(() => {
  cleanup();
  // eslint-disable-next-line unicorn/no-global-object-property-assignment -- the page's draw watch is a global that Shell.astro sets, and this test stands in for it
  globalThis.__atomautDraw = undefined;
  rstest.useRealTimers();
});

const FRAME_MS = 16;
const frames = (ms: number) => act(async () => { await rstest.advanceTimersByTimeAsync(ms); });

/** A watch on `window` of a first load that is loading until `loading.now` is false, with whatever `over` says of it. */
function watching(over: Partial<DrawWatch> = {}) {
  const loading = { now: true };
  let isSent = false;
  const watch: DrawWatch = { kind: "first-load", skeleton: true, hidden: false, get sent() { return isSent; }, stop: () => { isSent = true; }, busy: () => loading.now, ...over };
  // eslint-disable-next-line unicorn/no-global-object-property-assignment -- the page's draw watch is a global that Shell.astro sets, and this test stands in for it
  globalThis.__atomautDraw = watch;
  return { watch, loading };
}

/** A client that keeps each report it is given. */
function service() {
  const sent: PageDraw[] = [];
  const client: Pick<Client, "reportDraw"> = {
    reportDraw: async (draw) => {
      sent.push(draw);
      return { ok: true, data: { stored: true } };
    },
  };
  return { sent, client };
}

describe("the page's report of its draw", () => {
  it("is sent at the first frame with nothing loading, once, however often the page draws again", async () => {
    const { watch, loading } = watching();
    const { sent, client } = service();
    const page = renderHook(() => useDrawReport("plugins", client));
    await frames(10 * FRAME_MS);
    expect(sent).toEqual([]);
    loading.now = false;
    await frames(FRAME_MS);
    expect(sent).toEqual([{ page: "Plugins", kind: "first-load", ms: expect.any(Number), skeleton: true }]);
    expect(sent[0].ms).toBeGreaterThanOrEqual(10 * FRAME_MS);
    expect(watch.sent).toBe(true);
    page.unmount();
    renderHook(() => useDrawReport("plugins", service().client));
    renderHook(() => useDrawReport("plugins", client));
    await frames(10 * FRAME_MS);
    expect(sent).toHaveLength(1);
  });

  it("is a first load for a navigation that showed a skeleton on a page load that missed a read (HEY-215)", async () => {
    forgetMisses();
    const { loading } = watching({ kind: "navigation" });
    readCached(null, "/api/never-kept");
    const { sent, client } = service();
    renderHook(() => useDrawReport("lessons", client));
    loading.now = false;
    await frames(2 * FRAME_MS);
    expect(sent).toEqual([{ page: "Lessons", kind: "first-load", ms: expect.any(Number), skeleton: true }]);
  });

  it("stays a navigation when the skeleton showed and every read was kept", async () => {
    forgetMisses();
    const { loading } = watching({ kind: "navigation" });
    const { sent, client } = service();
    renderHook(() => useDrawReport("lessons", client));
    loading.now = false;
    await frames(2 * FRAME_MS);
    expect(sent).toEqual([{ page: "Lessons", kind: "navigation", ms: expect.any(Number), skeleton: true }]);
  });

  it("is sent at 30 s by a page that is still loading", async () => {
    watching();
    const { sent, client } = service();
    renderHook(() => useDrawReport("runs", client));
    await frames(29_000);
    expect(sent).toEqual([]);
    await frames(2_000);
    expect(sent).toEqual([{ page: "Runs", kind: "first-load", ms: 30_000, skeleton: true }]);
  });

  it("is not sent by a tab that was hidden before it drew, which makes no other one either", async () => {
    const { watch, loading } = watching({ hidden: true });
    const { sent, client } = service();
    renderHook(() => useDrawReport("plugins", client));
    loading.now = false;
    await frames(2 * FRAME_MS);
    expect(sent).toEqual([]);
    expect(watch.sent).toBe(true);
  });

  it("is not made for a page the script does not watch", async () => {
    const { sent, client } = service();
    renderHook(() => useDrawReport("plugins", client));
    await frames(2 * FRAME_MS);
    expect(sent).toEqual([]);
  });
});
