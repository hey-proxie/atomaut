/** usePoll reads on focus, and the current data it hands a link builder. */
import { act, renderHook } from "@testing-library/react";
import { usePoll } from "./use-poll.ts";
import { ok, held, advance, seen, setVisibility, LOCAL, scriptedPoll, polling, scripted, restart, focusWindow } from "./use-poll-fixture.ts";

beforeEach(() => {
  rstest.useFakeTimers();
  setVisibility("visible");
});
afterEach(() => {
  rstest.useRealTimers();
});

describe("usePoll reads again on focus and when the page is shown (A11-211)", () => {
  it("reads at once when the window gains focus, without waiting for the 5s timer", async () => {
    const { calls, start } = await scriptedPoll([ok([1])]);
    await advance(1_000);
    await act(async () => { focusWindow(); });
    await advance(0);
    expect(seen(calls, start)).toEqual([0, 1_000]);
    await advance(5_000);
    expect(seen(calls, start)).toEqual([0, 1_000, 6_000]);
  });

  it("reads at once when the page is shown, and the failures in a row are forgotten so the next wait is 2s", async () => {
    const { calls, start } = await scriptedPoll<number[]>([restart(), restart(), restart(), restart(), restart(), restart(), ok([1])]);
    await advance(2_000 + 4_000 + 8_000);
    expect(seen(calls, start)).toEqual([0, 2_000, 6_000, 14_000]);
    await act(async () => { setVisibility("visible"); });
    await advance(0);
    expect(seen(calls, start)).toEqual([0, 2_000, 6_000, 14_000, 14_000]);
    await advance(1_999);
    expect(calls).toHaveLength(5);
    await advance(1);
    expect(seen(calls, start).slice(5)).toEqual([16_000]);
  });

  it("resets the backoff on focus", async () => {
    const { calls, start } = await scriptedPoll<number[]>([restart()]);
    await advance(2_000 + 4_000 + 8_000);
    await act(async () => { focusWindow(); });
    await advance(0);
    await advance(2_000);
    expect(seen(calls, start)).toEqual([0, 2_000, 6_000, 14_000, 14_000, 16_000]);
  });

  it("makes one read when a focus and a return to the page land together", async () => {
    const { read, state } = held();
    await polling(read);
    await act(async () => {
      focusWindow();
      setVisibility("hidden");
      setVisibility("visible");
      focusWindow();
    });
    expect(state.started).toBe(1);
  });

  it("makes no read on focus while the page is hidden, nor for a one-shot read that has succeeded", async () => {
    const { read, calls } = scripted([ok([1])]);
    await polling(read);
    setVisibility("hidden");
    await act(async () => { focusWindow(); });
    expect(calls).toHaveLength(1);
    const once = scripted([ok([1])]);
    setVisibility("visible");
    await polling(once.read, { connection: LOCAL, repeat: false });
    await act(async () => { focusWindow(); });
    await advance(0);
    expect(once.calls).toHaveLength(1);
  });

  it("stops listening for focus when the hook unmounts", async () => {
    const { read, calls } = scripted([ok([1])]);
    const { unmount } = await polling(read);
    unmount();
    await act(async () => { focusWindow(); });
    expect(calls).toHaveLength(1);
  });
});

describe("usePoll.current, the data fresh enough to build a link from (A11-211)", () => {
  it("resolves to the held data while it was read no more than 5s ago, and reads nothing", async () => {
    const { read, calls } = scripted([ok([1]), ok([2])]);
    const { result } = await polling(read);
    await advance(4_999);
    expect(await result.current.current()).toEqual([1]);
    expect(calls).toHaveLength(1);
  });

  it("reads now when the data is older than 5s, and resolves to that read's data", async () => {
    rstest.setSystemTime(Date.now());
    const { read, calls } = scripted([ok([1]), ok([2]), ok([3])]);
    const { result } = await polling(read);
    setVisibility("hidden");
    await advance(5_001);
    expect(calls).toHaveLength(1);
    let found: number[] | null = null;
    await act(async () => { found = await result.current.current(); });
    expect(found).toEqual([2]);
    expect(calls).toHaveLength(2);
    expect(result.current.data).toEqual([2]);
  });

  it("resolves to null when the read it makes fails, and to null before any data", async () => {
    const { read } = scripted<number[]>([ok([1]), restart()]);
    const { result } = await polling(read);
    setVisibility("hidden");
    await advance(5_001);
    let found: number[] | null = [0];
    await act(async () => { found = await result.current.current(); });
    expect(found).toBeNull();
    expect(result.current.data).toEqual([1]);
  });

  it("joins the read already in flight instead of starting another", async () => {
    const { read, state } = held();
    const { result } = await polling(read);
    let found: number[] | null = null;
    await act(async () => {
      const pending = result.current.current();
      state.release(ok([7]));
      found = await pending;
    });
    expect(state.started).toBe(1);
    expect(found).toEqual([7]);
  });

  it("says when the last good data was read, and keeps that time through a failure", async () => {
    const { read } = scripted<number[]>([ok([1]), restart()]);
    const { result } = renderHook(() => usePoll(read, { connection: LOCAL }));
    expect(result.current.readAt).toBeNull();
    await advance(0);
    const first = result.current.readAt;
    expect(first).toBe(Date.now());
    await advance(5_000);
    expect(result.current.state).toBe("reconnecting");
    expect(result.current.readAt).toBe(first);
  });
});
