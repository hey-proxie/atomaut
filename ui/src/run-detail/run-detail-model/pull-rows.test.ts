import { runFor } from "../../../test/run-detail/run-detail-runs.ts";
import type { RunEntry } from "../../runs/index.types.ts";
import { noPullsText, pullRowsOf } from "./pull-rows.ts";

describe("the pull requests", () => {
  it("says Approved at the head's first seven letters for an approved pull request", () => {
    expect(pullRowsOf(runFor("ready"))).toEqual([{ url: "https://github.com/a11ign/lab/pull/150", href: "https://github.com/a11ign/lab/pull/150", label: "a11ign/lab #150", detail: "Approved at 1f6009d", state: "Approved", tone: "approved" }]);
  });

  it("says Merged for a merged one and Draft for a draft the run opened", () => {
    expect(pullRowsOf(runFor("done")).map(({ label, state, detail }) => [label, state, detail])).toEqual([["a11ign/lab #149", "Merged", ""], ["a11ign/a11ign #5801", "Merged", ""]]);
    expect(pullRowsOf(runFor("awaiting")).map(({ state, detail }) => [state, detail])).toEqual([["Draft", "Draft"]]);
  });

  it("says Closed for one closed unmerged and Open for any other", () => {
    const run = { ...runFor("done"), pullStates: { "https://github.com/a11ign/lab/pull/149": "closed" } } as RunEntry;
    expect(pullRowsOf(run).map(({ state }) => state)).toEqual(["Closed", "Open"]);
  });

  it("links no pull request whose address is not http or https", () => {
    const run = { ...runFor("done"), outcome: { kind: "ready-pr", prs: [{ repo: "x/y", url: "javascript:alert(1)" }] } } as RunEntry;
    expect(pullRowsOf(run)[0].href).toBe("");
  });

  it("says the worker opens them when its steps finish on the boards of a run still to work, and that it opened none on the rest", () => {
    expect(noPullsText("running")).toBe("None yet. The worker opens them when its steps finish.");
    expect(noPullsText("queued")).toBe("None yet. The worker opens them when its steps finish.");
    expect(noPullsText("blocked")).toBe("None yet. The worker opens them when its steps finish.");
    expect(noPullsText("failed")).toBe("This run opened no pull requests.");
  });
});
