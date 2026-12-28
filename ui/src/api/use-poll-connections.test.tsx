/** usePoll when the connection changes or the hook unmounts. */
import { act, renderHook } from "@testing-library/react";

import type { Answer } from "./answer.types.ts";
import { type ViewConnection } from "./types.ts";
import { usePoll } from "./use-poll.ts";
import type { AnswerSink } from "./use-poll-connections.types.ts";
import { advance, held, LOCAL, ok, polling, scripted, setVisibility } from "./use-poll-fixture.ts";

beforeEach(() => {
  rstest.useFakeTimers();
  setVisibility("visible");
});
afterEach(() => {
  rstest.useRealTimers();
});

describe("usePoll connections", () => {
  it("starts again from loading with none of the old data on a change of connection", async () => {
    const { read, calls } = scripted([ok(["data of here"])]);
    const { result, rerender } = renderHook(({ connection }) => usePoll(read, { connection }), { initialProps: { connection: LOCAL as ViewConnection } });
    await advance(0);
    expect(result.current.data).toEqual(["data of here"]);
    rerender({ connection: { name: "there", kind: "ssh" } });
    expect(result.current).toMatchObject({ state: "loading", data: null });
    await advance(0);
    expect(calls).toHaveLength(2);
  });

  it("aborts the read in flight on a change of connection", async () => {
    const signals: AbortSignal[] = [];
    const read = (signal: AbortSignal) => new Promise<Answer<string[]>>(() => { signals.push(signal); });
    const { rerender } = renderHook(({ connection }) => usePoll(read, { connection }), { initialProps: { connection: LOCAL as ViewConnection } });
    await advance(0);
    expect(signals[0].aborted).toBe(false);
    rerender({ connection: { name: "there", kind: "ssh" } });
    expect(signals[0].aborted).toBe(true);
  });

  it("drops an answer read for the connection it left", async () => {
    const answers: AnswerSink[] = [];
    const read = () => new Promise<Answer<string[]>>((resolve) => { answers.push(resolve); });
    const { result, rerender } = renderHook(({ connection }) => usePoll(read, { connection }), { initialProps: { connection: LOCAL as ViewConnection } });
    await advance(0);
    rerender({ connection: { name: "there", kind: "ssh" } });
    await advance(0);
    await act(async () => { answers[0](ok(["of here"])); });
    expect(result.current).toMatchObject({ state: "loading", data: null });
    await act(async () => { answers[1](ok(["of there"])); });
    expect(result.current).toMatchObject({ state: "ready", data: ["of there"] });
  });

  it("aborts its read in flight when it unmounts", async () => {
    const signals: AbortSignal[] = [];
    const read = (signal: AbortSignal) => new Promise<Answer<string[]>>(() => { signals.push(signal); });
    const { unmount } = renderHook(() => usePoll(read, { connection: LOCAL }));
    await advance(0);
    unmount();
    expect(signals[0].aborted).toBe(true);
  });

  it("does not poll on after an unmount whose read was still in flight", async () => {
    const { read, state } = held();
    const { unmount } = await polling(read);
    unmount();
    await act(async () => { state.release(ok([1])); });
    await advance(60_000);
    expect(state.started).toBe(1);
  });

  it("stops polling when it unmounts", async () => {
    const { read, calls } = scripted([ok([1])]);
    const { unmount } = renderHook(() => usePoll(read, { connection: LOCAL }));
    await advance(0);
    unmount();
    await advance(60_000);
    expect(calls).toHaveLength(1);
  });
});
