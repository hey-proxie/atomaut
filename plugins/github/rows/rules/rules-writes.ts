import type { RowsRun } from "../../../../src/plugins/contracts/code-host-rows.ts";

/**
 * Creates the label `name` in `repo`, or leaves it (`--force`, so a second claim's create is harmless). A refused write throws, since a write that failed is never a write that was done.
 * @param write the label to create, and where
 * @param write.repo the tracker the label is created in
 * @param write.name the label's name
 * @param write.run the runner the command goes through
 */
export function ensureLabelIn({ repo, name, run }: { repo: string; name: string; run: RowsRun }): void {
  run(["label", "create", name, "--repo", repo, "--force"]);
}

/**
 * Puts `label` on row `number` of `repo`. A refused write throws, since a write that failed is never a write that was done.
 * @param write the label to put on the row, and where
 * @param write.repo the tracker the row lives in
 * @param write.number the row's number
 * @param write.label the label's name
 * @param write.run the runner the command goes through
 */
export function addLabelToRowIn({ repo, number, label, run }: { repo: string; number: number; label: string; run: RowsRun }): void {
  run(["issue", "edit", String(number), "--repo", repo, "--add-label", label]);
}

/**
 * What changed in `repo` between commit `sha` and its `main`: GitHub's own compare, one call, nothing cloned. `null` when GitHub cannot say (no `gh`, no token, offline, an unknown sha, an answer of another shape): CANNOT
 * ASK, and never "nothing changed". The caller reports a null by name.
 * @param compare the commit to compare, and where
 * @param compare.repo the tracker the row lives in
 * @param compare.sha the commit the compare starts from
 * @param compare.run the runner the command goes through
 */
export function compareShaWithMain({ repo, sha, run }: { repo: string; sha: string; run: RowsRun }): { status: string; files: string[] } | null {
  try {
    const parsed = JSON.parse(run(["api", `repos/${repo}/compare/${sha}...main`, "--jq", "{status: .status, files: [.files[].filename]}"]));
    return typeof parsed.status === "string" && Array.isArray(parsed.files) ? parsed : null;
  } catch (error) {
    void error;
    return null;
  }
}
