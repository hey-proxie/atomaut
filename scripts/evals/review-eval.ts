#!/usr/bin/env node
/**
 * Nothing here writes to GitHub: the reads are read-only, and the reviewer runs in a read-only sandbox with no network. It writes only under a fresh temporary directory it prints.
 */
import { execFileSync } from "node:child_process";

import { present } from "../../src/lib/present.ts";
import { importPlugin } from "../../src/plugins/activation/loader.ts";
import type { RowsRun } from "../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";
import { defaultCatalog } from "../../src/plugins/registry.ts";
import { rows } from "../../src/plugins/rows.ts";
import { main } from "../../src/review/review-eval.ts";
import type { ReviewerWordsModule } from "../../src/review/review-eval.types.ts";
import type { EvalDependencies } from "../../src/review/review-eval/evaluate.types.ts";
import { codexReview } from "../../src/run-eval/codex-reviewer.ts";

const BIG_BUFFER = 256 * 1024 * 1024;

/**
 * `rows()` loads the code host on its own, so this script needs no activation. A diff of a large pull request is read whole, so the buffer is this script's own, and `echo: false` keeps what `gh` prints on stderr out of the output.
 */
const gh = (): RowsRun => rows().runnerWith({ maxBuffer: BIG_BUFFER, echo: false });

/** The catalogue's entry for the reviewer plugin. */
const atomicPlugin = present(defaultCatalog().plugins.find(({ name }) => name === "atomic"), "the atomic reviewer in the catalogue");

/** The reviewer plugin's entry, loaded as every bundled plugin is: core imports no plugin's code. */
const reviewer = await importPlugin(atomicPlugin) as unknown as ReviewerWordsModule;

/**
 * The reads of the review eval, the checkout of the head and the reviewer. The checkout uses `git`, not a tarball through `gh api`, since the `gh` wrapper reads output as text and truncates a binary body; a depth-1 fetch of the head's SHA is the commit's tree and nothing else.
 */
const dependencies: EvalDependencies = {
  readPullRequest: (repository, number) => rows().pullForReviewEvalOf({ repo: repository, number, run: gh() }),
  readRow: (repository, number) => rows().rowForReviewEvalOf({ repo: repository, number, run: gh() }),
  readDiff: (repository, base, head) => rows().compareDiffOf({ repo: repository, base, head, run: gh() }),
  checkout: (repository, sha, directory) => {
    const git = (...arguments_: string[]) => execFileSync("git", arguments_, { cwd: directory, stdio: ["ignore", "ignore", "pipe"] });
    git("init", "--quiet", ".");
    git("remote", "add", "origin", `https://github.com/${repository}.git`);
    git("fetch", "--quiet", "--depth", "1", "origin", sha);
    git("checkout", "--quiet", "FETCH_HEAD");
  },
  review: codexReview,
  reviewerWords: ({ number, head, doneWhen, decisions }) => reviewer.reviewWords(`Ready (not a draft) #${number} at \`${head.slice(0, 8)}\` has settled green checks and no verdict at that head.`, { doneWhen, ...(decisions !== undefined && { decisions }) }),
};

process.exitCode = await main(process.argv.slice(2), dependencies);
