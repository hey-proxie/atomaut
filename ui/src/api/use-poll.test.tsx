/** usePoll cadence: when each read starts, the backoff and the one-shot read. */
import { act, renderHook } from "@testing-library/react";
import { usePoll } from "./use-poll.ts";
import { ok, fail, held, advance, seen, setVisibility, LOCAL, scripted } from "./use-poll-fixture.ts";

beforeEach(() => {
  rstest.useFakeTimers();
  setVisibility("visible");
});
afterEach(() => {
  rstest.useRealTimers();
});

describe("usePoll cadence", () => {
  it("reads at once and then every 5s after a success", async () => {
    const start = Date.now();
    const { read, calls } = scripted([ok([1])]);
    renderHook(() => usePoll(read, { connection: LOCAL }));
    await advance(0);
    await advance(5_000);
    await advance(5_000);
    expect(seen(calls, start)).toEqual([0, 5_000, 10_000]);
  });

  it("backs off 2s, 4s, 8s, 16s and 32s after five failures, then reads 5s after the success", async () => {
    const start = Date.now();
    const { read, calls } = scripted<number[]>([fail(), fail(), fail(), fail(), fail(), ok([1]), ok([1])]);
    renderHook(() => usePoll(read, { connection: LOCAL }));
    await advance(0);
    await advance(2_000 + 4_000 + 8_000 + 16_000 + 32_000 + 5_000);
    expect(seen(calls, start)).toEqual([0, 2_000, 6_000, 14_000, 30_000, 62_000, 67_000]);
  });

  it("does not read early: one millisecond short of the delay makes no read", async () => {
    const { read, calls } = scripted<number[]>([fail(), ok([1])]);
    renderHook(() => usePoll(read, { connection: LOCAL }));
    await advance(0);
    await advance(1_999);
    expect(calls).toHaveLength(1);
    await advance(1);
    expect(calls).toHaveLength(2);
  });

  it("stays at 60s after the backoff reaches it, however long the failures run", async () => {
    const start = Date.now();
    const { read, calls } = scripted<number[]>([fail()]);
    renderHook(() => usePoll(read, { connection: LOCAL }));
    await advance(0);
    await advance(2_000 + 4_000 + 8_000 + 16_000 + 32_000 + 60_000 * 4);
    const gaps = seen(calls, start).map((at, index, all) => at - (all[index - 1] ?? 0)).slice(1);
    expect(gaps).toEqual([2_000, 4_000, 8_000, 16_000, 32_000, 60_000, 60_000, 60_000, 60_000]);
  });

  it("starts the backoff over at 2s after a success", async () => {
    const start = Date.now();
    const { read, calls } = scripted<number[]>([fail(), fail(), ok([1]), fail(), ok([1])]);
    renderHook(() => usePoll(read, { connection: LOCAL }));
    await advance(0);
    await advance(2_000 + 4_000 + 5_000 + 2_000);
    expect(seen(calls, start)).toEqual([0, 2_000, 6_000, 11_000, 13_000]);
  });

  it("keeps one read in flight: a slow answer does not start another", async () => {
    const { read, state } = held();
    renderHook(() => usePoll(read, { connection: LOCAL }));
    await advance(30_000);
    expect(state.started).toBe(1);
    await act(async () => { state.release(ok([1])); });
    await advance(4_999);
    expect(state.started).toBe(1);
    await advance(1);
    expect(state.started).toBe(2);
  });
});

describe("usePoll's cap on the wait after failures (A11-217)", () => {
  it("keeps the failures' wait within maxWaitMs when it names less: 2s, 4s, then every 5s (A11-217)", async () => {
    const start = Date.now();
    const { read, calls } = scripted<number[]>([fail()]);
    renderHook(() => usePoll(read, { connection: LOCAL, maxWaitMs: () => 5_000 }));
    await advance(0);
    await advance(2_000 + 4_000 + 5_000 * 4);
    const gaps = seen(calls, start).map((at, index, all) => at - (all[index - 1] ?? 0)).slice(1);
    expect(gaps).toEqual([2_000, 4_000, 5_000, 5_000, 5_000, 5_000]);
  });

  it("asks maxWaitMs each time a read is scheduled, so the cap can come and go with the page's state (A11-217)", async () => {
    const start = Date.now();
    const { read, calls } = scripted<number[]>([fail()]);
    const cap = { ms: Infinity };
    renderHook(() => usePoll(read, { connection: LOCAL, maxWaitMs: () => cap.ms }));
    await advance(0);
    await advance(2_000 + 4_000 + 8_000);
    cap.ms = 5_000;
    await advance(16_000);
    await advance(5_000 + 5_000);
    const gaps = seen(calls, start).map((at, index, all) => at - (all[index - 1] ?? 0)).slice(1);
    expect(gaps.slice(0, 4)).toEqual([2_000, 4_000, 8_000, 16_000]);
    expect(gaps.slice(4, 6)).toEqual([5_000, 5_000]);
  });
});

describe("usePoll with repeat: false, a read made once", () => {
  it("makes one read after a success and no more, however far the timers advance", async () => {
    const { read, calls } = scripted([ok([1])]);
    const { result } = renderHook(() => usePoll(read, { connection: LOCAL, repeat: false }));
    await advance(0);
    await advance(60_000);
    expect(calls).toHaveLength(1);
    expect(result.current.state).toBe("ready");
  });

  it("does not read again when the page is hidden and shown", async () => {
    const { read, calls } = scripted([ok([1])]);
    renderHook(() => usePoll(read, { connection: LOCAL, repeat: false }));
    await advance(0);
    act(() => setVisibility("hidden"));
    act(() => setVisibility("visible"));
    await advance(0);
    expect(calls).toHaveLength(1);
  });

  it("still backs off 2s, 4s, 8s after failures, and stops after the success", async () => {
    const start = Date.now();
    const { read, calls } = scripted<number[]>([fail(), fail(), fail(), ok([1])]);
    renderHook(() => usePoll(read, { connection: LOCAL, repeat: false }));
    await advance(0);
    await advance(2_000 + 4_000 + 8_000);
    await advance(60_000);
    expect(seen(calls, start)).toEqual([0, 2_000, 6_000, 14_000]);
  });

  it("reads again on refresh, and then waits again", async () => {
    const { read, calls } = scripted([ok([1]), ok([2])]);
    const { result } = renderHook(() => usePoll(read, { connection: LOCAL, repeat: false }));
    await advance(0);
    act(() => result.current.refresh());
    await advance(0);
    await advance(60_000);
    expect(calls).toHaveLength(2);
    expect(result.current.data).toEqual([2]);
  });

  it("is empty for an empty list, as any read is", async () => {
    const { read } = scripted<number[]>([ok([])]);
    const { result } = renderHook(() => usePoll(read, { connection: LOCAL, repeat: false }));
    await advance(0);
    expect(result.current.state).toBe("empty");
  });
});
