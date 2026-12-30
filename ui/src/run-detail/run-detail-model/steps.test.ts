import { runFor } from "../../../test/run-detail/run-detail-runs.ts";
import type { RunEntry } from "../../runs/index.types.ts";
import { stepsOf } from "./steps.ts";

describe("the steps", () => {
  const steps = { ...runFor("running"), plannedSteps: [{ n: 1, title: "one" }, { n: 2, title: "two" }, { n: 3, title: "three" }] } as RunEntry;

  it("marks the current step now, the ones before it done and the ones after it not started", () => {
    expect(stepsOf({ ...steps, currentStep: 2 } as RunEntry).map(({ text, mark }) => [text, mark])).toEqual([["one", "done"], ["two", "now"], ["three", "next"]]);
  });

  it("marks every step not started when the worker has named none", () => {
    expect(stepsOf({ ...steps, currentStep: undefined } as RunEntry).map(({ mark }) => mark)).toEqual(["next", "next", "next"]);
  });

  it("marks every step done when the current step is past the last", () => {
    expect(stepsOf({ ...steps, currentStep: 4 } as RunEntry).map(({ mark }) => mark)).toEqual(["done", "done", "done"]);
  });

  it("draws the steps of a finished run, which keeps them, with none spinning: the steps it reached are done and the rest not started", () => {
    expect(stepsOf({ ...steps, phase: "finished", currentStep: 2 } as RunEntry).map(({ text, mark }) => [text, mark])).toEqual([["one", "done"], ["two", "done"], ["three", "next"]]);
    expect(stepsOf({ ...steps, phase: "finished", currentStep: undefined } as RunEntry).map(({ mark }) => mark)).toEqual(["next", "next", "next"]);
  });

  it("draws the steps a finished entry of the queue kept", () => {
    const kept = { ...runFor("done"), plannedSteps: [{ n: 1, title: "one" }, { n: 2, title: "two" }], currentStep: 2 } as RunEntry;
    expect(stepsOf(kept).map(({ text, mark }) => [text, mark])).toEqual([["one", "done"], ["two", "done"]]);
  });

  it("draws none for a run that recorded no steps", () => {
    expect(stepsOf({ ...steps, plannedSteps: undefined } as RunEntry)).toEqual([]);
    expect(stepsOf(runFor("done"))).toEqual([]);
  });
});
