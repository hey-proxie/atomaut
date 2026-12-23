/** This file names no `gh` and spawns nothing (`index.test.ts` holds it to that). A refused `run` throws. */
import type { RowsRun as Run } from "../../../src/plugins/contracts/code-host-rows.ts";

/**
 * Creates the label a triage row carries. `--force`, so a second tick's create is harmless. It is written here, not in `src/work-gate/pr-orders.ts` (outside the plugin), because `gh-call-ratchet.test.ts` requires these calls to be written here.
 *
 * @param input the arguments of the write
 * @param input.repo the repository as `owner/name`
 * @param input.label the label's name
 * @param input.description the label's description
 * @param input.run the runner that asks gh for the answer
 */
export function ensureTriageLabel({ repo, label, description, run }: { repo: string; label: string; description: string; run: Run }): void {
  run(["label", "create", label, "--repo", repo, "--force", "--description", description]);
}
