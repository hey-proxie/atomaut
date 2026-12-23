/** usePoll when it is not enabled, and the states it reports. */
import { act, renderHook } from "@testing-library/react";
import { writeCached } from "./session-cache.ts";
import { usePoll } from "./use-poll.ts";
import { ok, fail, advance, seen, setVisibility, LOCAL, scriptedPoll, scripted } from "./use-poll-fixture.ts";

beforeEach(() => {
  rstest.useFakeTimers();
  setVisibility("visible");
});
afterEach(() => {
  rstest.useRealTimers();
});

describe("usePoll when it is not enabled (A11-383)", () => {
  it("makes no read, shows nothing kept for the path, and reads from the moment it is enabled", async () => {
    writeCached(LOCAL, "/api/kept", [9]);
    const { read: scriptedRead, calls } = scripted([ok([1])]);
    const kept = Object.assign(scriptedRead, { path: "/api/kept" });
    const rendered = renderHook(({ enabled }) => usePoll(kept, { connection: LOCAL, enabled }), { initialProps: { enabled: false } });
    await advance(20_000);
    expect(calls.length).toBe(0);
    expect(rendered.result.current).toMatchObject({ state: "loading", data: null, cached: false });
    rendered.rerender({ enabled: true });
    await advance(0);
    expect(calls.length).toBe(1);
    expect(rendered.result.current.data).toEqual([1]);
  });

  it("stops reading when it is disabled, and a refresh asked then reads nothing", async () => {
    const { read: scriptedRead, calls } = scripted([ok([1])]);
    const rendered = renderHook(({ enabled }) => usePoll(scriptedRead, { connection: LOCAL, enabled }), { initialProps: { enabled: true } });
    await advance(0);
    rendered.rerender({ enabled: false });
    const before = calls.length;
    act(() => rendered.result.current.refresh());
    await advance(20_000);
    expect(calls.length).toBe(before);
  });
});

describe("usePoll states", () => {
  it("is loading before the first answer, empty for an empty list and ready otherwise", async () => {
    const { read } = scripted([ok<number[]>([]), ok([1])]);
    const { result } = renderHook(() => usePoll(read, { connection: LOCAL }));
    expect(result.current).toMatchObject({ state: "loading", data: null, refusal: null });
    await advance(0);
    expect(result.current).toMatchObject({ state: "empty", data: [], refusal: null });
    await advance(5_000);
    expect(result.current).toMatchObject({ state: "ready", data: [1] });
  });

  it("decides empty with the page's own isEmpty for an object answer", async () => {
    const { read } = scripted([ok({ entries: [] as number[] })]);
    const { result } = renderHook(() => usePoll(read, { connection: LOCAL, isEmpty: (queue) => queue.entries.length === 0 }));
    await advance(0);
    expect(result.current.state).toBe("empty");
  });

  it("keeps the last good data through an error and says why, and clears the reason on the next success", async () => {
    const { read } = scripted<number[]>([ok([1]), fail("the tracker is down"), ok([2])]);
    const { result } = renderHook(() => usePoll(read, { connection: LOCAL }));
    await advance(0);
    await advance(5_000);
    expect(result.current).toMatchObject({ state: "error", data: [1], refusal: "the tracker is down" });
    await advance(2_000);
    expect(result.current).toMatchObject({ state: "ready", data: [2], refusal: null });
  });

  it("refresh reads at once and starts the backoff over: a failure it meets waits 2s, not the 16s the failures in a row would", async () => {
    const { result, calls, start } = await scriptedPoll<number[]>([fail(), fail(), fail(), fail(), fail()]);
    for (const ms of [2_000, 4_000, 1_000]) await advance(ms);
    expect(seen(calls, start)).toEqual([0, 2_000, 6_000]);
    await act(async () => { result.current.refresh(); });
    await advance(0);
    expect(seen(calls, start)).toEqual([0, 2_000, 6_000, 7_000]);
    await advance(1_999);
    expect(calls).toHaveLength(4);
    await advance(1);
    expect(seen(calls, start)).toEqual([0, 2_000, 6_000, 7_000, 9_000]);
    await advance(4_000);
    expect(seen(calls, start)).toEqual([0, 2_000, 6_000, 7_000, 9_000, 13_000]);
  });

  it("refresh after a success leaves the 5s cadence as it was", async () => {
    const { result, calls, start } = await scriptedPoll<number[]>([ok([1])]);
    await advance(1_000);
    await act(async () => { result.current.refresh(); });
    await advance(0);
    await advance(5_000);
    expect(seen(calls, start)).toEqual([0, 1_000, 6_000]);
  });
});
