/** usePoll reads that land together, and how it follows page visibility. */
import { act, renderHook } from "@testing-library/react";
import { usePoll } from "./use-poll.ts";
import { ok, fail, held, advance, seen, setVisibility, LOCAL, polling, scripted } from "./use-poll-fixture.ts";

beforeEach(() => {
  rstest.useFakeTimers();
  setVisibility("visible");
});
afterEach(() => {
  rstest.useRealTimers();
});

describe("usePoll reads that land together", () => {
  it("starts one read when refresh and a return to the page land while a read is in flight", async () => {
    const { read, state } = held();
    const { result } = await polling(read);
    await act(async () => {
      result.current.refresh();
      result.current.refresh();
      setVisibility("hidden");
      setVisibility("visible");
    });
    expect(state.started).toBe(1);
  });
});

describe("usePoll visibility", () => {
  it("makes no read while the page is hidden however far the timers advance, and reads at once when it is shown", async () => {
    const start = Date.now();
    const { read, calls } = scripted([ok([1])]);
    await polling(read);
    expect(calls).toHaveLength(1);
    setVisibility("hidden");
    await advance(10 * 60_000);
    expect(calls).toHaveLength(1);
    await act(async () => { setVisibility("visible"); });
    await advance(0);
    expect(seen(calls, start)).toEqual([0, 10 * 60_000]);
    await advance(5_000);
    expect(seen(calls, start)).toEqual([0, 10 * 60_000, 10 * 60_000 + 5_000]);
  });

  it("makes no read at all when it starts hidden, until it is shown", async () => {
    setVisibility("hidden");
    const { read, calls } = scripted([ok([1])]);
    const { result } = renderHook(() => usePoll(read, { connection: LOCAL }));
    await advance(60_000);
    expect(calls).toHaveLength(0);
    expect(result.current.state).toBe("loading");
    await act(async () => { setVisibility("visible"); });
    await advance(0);
    expect(calls).toHaveLength(1);
    expect(result.current.state).toBe("ready");
  });

  it("schedules no read for an answer that arrives while hidden, and no backoff read either", async () => {
    const { read, state } = held();
    await polling(read);
    setVisibility("hidden");
    await act(async () => { state.release(fail()); });
    await advance(5 * 60_000);
    expect(state.started).toBe(1);
  });
});
