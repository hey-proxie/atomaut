/**
 * This file names no `gh` and spawns nothing: `index.test.ts` holds this folder to that, and the spawn stays with whoever owns the runner.
 * It is here, not inline in `pr-hold.ts`, because `gh-call-ratchet.test.ts` baselines that file, and a new call shape goes into the plugin, never into a file that holds a baseline.
 */
import type { PullViewFields } from "../../../../src/plugins/contracts/code-host-rows/answer-shapes.types.ts";
import { presentedRow } from "../present-row.ts";
import type { PullRequestFieldsRequest } from "./pull-request-fields.types.ts";

/**
 * A pull request's `fields` (a `--json` list), read in `repo`, or `null` when they could not be had: a refused `run`, or an answer that does not parse. Absence is not
 * proof, so the caller notes it and reads no further edge from that pull request.
 * @param read the pull request to read
 * @param read.repo the repository, as `owner/name`
 * @param read.number the pull request's number in that repository, or its head branch
 * @param read.fields the `--json` list of fields to read
 * @param read.run the executor that runs `gh`
 */
export function pullRequestFieldsOf({ repo, number, fields, run }: PullRequestFieldsRequest): PullViewFields | null {
  try {
    const answered: PullViewFields | null = JSON.parse(run(["pr", "view", String(number), "--repo", repo, "--json", fields]));
    return presentedRow(answered);
  } catch (error) {
    void error;
    return null;
  }
}
