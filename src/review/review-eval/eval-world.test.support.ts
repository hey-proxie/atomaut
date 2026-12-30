/** A fake world for the eval: reads that answer, and a reviewer the test writes. */
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { RecordingDependencies, ReviewerFunction } from "./eval-world.test.support.types.ts";
import type { EvalDependencies } from "./evaluate.types.ts";
import { SETS } from "./sets.ts";
import type { EvalPr } from "./sets.types.ts";

export const workDirectory = () => temporaryDirectory("review-eval-test-");
export const never = () => { throw new Error("the reviewer must not be asked"); };
export const live = () => { throw new Error("a recorded entry reads nothing live"); };
export const BASE = "b".repeat(40);
export const HEAD = "a".repeat(40);
export const ONE: EvalPr = { repo: "a11ign/agent-org", number: 1138, label: "not convinced" };
export const SET = SETS["blind-2026-10-12"];
export const DECLARED_GAP = SETS["declared-gap-2026-12-22"];

const QUIET_READS: Pick<EvalDependencies, "readPullRequest" | "readRow" | "readDiff" | "checkout"> = {
  readPullRequest: (repository, number) => ({ title: `title of ${repository}#${number}`, body: `Closes #${number + 1000}\n\nthe body`, baseRefOid: BASE, headRefOid: HEAD }),
  readRow: (repository, number) => ({ title: `row ${repository}#${number}`, body: "## Done-when\n1. a thing" }),
  readDiff: () => "diff --git a/x b/x\n+changed line\n",
  checkout: () => {},
};

/**
 * A fake world: every pull request closes `#7`, has a diff, and is answered by `reviewer`, which sees the prompt and the tree it works in.
 * @param reviewer The reviewer, which sees the prompt and the tree it works in.
 * @param over The reads and seams to replace.
 */
export function world(reviewer: ReviewerFunction, over: Partial<EvalDependencies> = {}): RecordingDependencies {
  const asked: string[] = [];
  return {
    asked,
    ...QUIET_READS,
    review: async (options) => {
      asked.push(options.prompt);
      return reviewer(options);
    },
    ...over,
  };
}
