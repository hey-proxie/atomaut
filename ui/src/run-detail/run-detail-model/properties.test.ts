import { queueFor, runFor } from "../../../test/run-detail/run-detail-runs.ts";
import type { RunEntry } from "../../runs/index.types.ts";
import { propertiesOf } from "./properties.ts";

describe("the properties", () => {
  it("lists the repositories, model, plan, worker and version of a run at work", () => {
    expect(propertiesOf(runFor("running"), queueFor("running"))).toEqual({ repos: "control, screenreader-fleet", model: "sonnet/high", plan: "Unattended plan", worker: "agents · a11y-worker-11", tokens: null, version: "On v0.286.0 (instance v0.286.1)" });
  });

  it("names the version when the release differs, and not at all for a finished run that holds no workspace", () => {
    const run = { ...runFor("running"), toolVersion: "v0.280.0" } as RunEntry;
    expect(propertiesOf(run, queueFor("running")).version).toBe("On v0.280 (instance v0.286)");
    expect(propertiesOf({ ...run, phase: "finished", workspace: undefined } as RunEntry, queueFor("running")).version).toBeNull();
    expect(propertiesOf({ ...run, phase: "finished" } as RunEntry, queueFor("running")).version).toBe("On v0.280 (instance v0.286)");
  });

  it("gives the tokens, and says Plan first for a queued run that plans before it works", () => {
    expect(propertiesOf(runFor("ready"), queueFor("ready")).tokens).toBe("74.2M in · 189k out");
    const planFirst = { ...runFor("queued"), plan: { model: "opus", effort: "high" }, planned: false } as RunEntry;
    expect(propertiesOf(planFirst, queueFor("queued")).plan).toBe("Plan first");
    expect(propertiesOf({ ...planFirst, plan: undefined } as RunEntry, queueFor("queued")).plan).toBe("—");
  });

  it("names the worker's instance alone when its host is the same word", () => {
    const run = { ...runFor("running"), worker: { instance: "agents", host: "agents" } } as RunEntry;
    expect(propertiesOf(run, queueFor("running")).worker).toBe("agents");
    expect(propertiesOf({ ...run, worker: undefined } as RunEntry, queueFor("running")).worker).toBeNull();
  });
});
