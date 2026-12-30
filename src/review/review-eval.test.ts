/**
 * agent-org#1268: the eval that proves the reviewer's `row-review` skill. Every behaviour of `review-eval.ts` is held here against fixtures, never against GitHub or a model:
 * the labelled set, the verdict reader, the scoring rule (agreement AND every `not convinced` agreeing), a read that fails counting against the agreement, the skill being put in the
 * reviewed tree, and the prompt carrying no label. The mutation each test is for is named in its title where it is not obvious.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { testEach } from "../lib/test-each.ts";
import { main } from "./review-eval.ts";
import { never, SET, workDirectory, world } from "./review-eval/eval-world.test.support.ts";
import type { ReviewerFunction } from "./review-eval/eval-world.test.support.types.ts";
import type { ReviewRequest } from "./review-eval/evaluate.types.ts";
import type { EvalPr } from "./review-eval/sets.types.ts";


test("HEY-302: a reviewer that approves #2603 fails the set", async () => {
  const { code, out } = await run(["--set", "declared-gap-2026-12-22", "--require", "1/1"], () => "VERDICT: convinced");
  assert.equal(code, 1);
  assert.match(out, /^FAIL$/m);
});

/**
 * A reviewer that answers every pull request with its blind label, except those named `wrong` (by number), which get the opposite. The pull request is found from the title in the prompt's file.
 * @param wrong The numbers of the pull requests answered with the opposite label.
 */
function answering(wrong: number[]) {
  return (options: ReviewRequest) => {
    const file = (options.prompt.split("\n").find((line) => line.includes("pull-request.md")) as string).replace(/^.*: /, "");
    const title = readFileSync(file, "utf8").split("\n", 1)[0];
    const number = Number(/#(\d+)$/.exec(title)?.[1]);
    const pr = SET.find((p) => p.number === number) as EvalPr;
    const isFlip = wrong.includes(number);
    const label = isFlip ? (pr.label === "convinced" ? "not convinced" : "convinced") : pr.label;
    return `VERDICT: ${label}`;
  };
}

/** How many reviews run at once: `max()` is the most that ran together. */
class InFlight {
  private now = 0;
  private most = 0;

  /** A review started. */
  enter(): void {
    this.now += 1;
    this.most = Math.max(this.most, this.now);
  }

  /** A review ended. */
  leave(): void {
    this.now -= 1;
  }

  /** The most reviews that ran at the same time. */
  max(): number {
    return this.most;
  }
}

async function assertRefusedWithoutReview(argv: string[], reviewer: ReviewerFunction): Promise<void> {
  const { code, err } = await run(argv, reviewer);
  assert.equal(code, 2, argv.join(" "));
  assert.match(err, /REFUSED/);
}

export async function run(argv: string[], reviewer: ReviewerFunction, inFlight?: InFlight) {
  let out = "";
  let error = "";
  const dependencies = world(reviewer, inFlight === undefined ? {} : {
    review: async (options) => {
      inFlight.enter();
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight.leave();
      return reviewer(options);
    },
  });
  const code = await main(argv, dependencies, { out: (t) => { out += t; }, err: (t) => { error += t; }, workDir: workDirectory() });
  return { code, out, err: error };
}

testEach("main: the row's Acceptance spelling (`--set name --require 9/11`) passes when the reviewer agrees on all eleven", [
  { name: "all eleven agree", argv: ["--set", "blind-2026-10-12", "--require", "9/11"], first: /agreement 11\/11 \(not convinced 5\/5\), required 9\/11/, second: /^PASS$/m },
  { name: "a subset without a requirement runs just those and reports no verdict", argv: ["--set", "blind-2026-10-12", "--only", "agent-org#1063,agent-org#1138"], first: /agreement 2\/2/, second: /no requirement asked/ },
], async (scenario) => {
  const { code, out } = await run(scenario.argv, answering([]));
  assert.equal(code, 0);
  assert.match(out, scenario.first);
  assert.match(out, scenario.second);
});

test("main: two wrong approvals of positives still pass at 9/11, and the report names the two", async () => {
  const { code, out } = await run(["--set=blind-2026-10-12", "--require=9/11"], answering([1068, 1100]));
  assert.equal(code, 0);
  assert.match(out, /agreement 9\/11/);
  assert.equal(out.split("\n").filter((line) => line.startsWith("DISAGREE")).length, 2);
});

test("main: one `not convinced` approved is exit 1 even at ten of eleven", async () => {
  const { code, out } = await run(["--set", "blind-2026-10-12", "--require", "9/11"], answering([1138]));
  assert.equal(code, 1);
  assert.match(out, /agreement 10\/11 \(not convinced 4\/5\)/);
  assert.match(out, /^FAIL$/m);
});

test("main: refusals exit 2 with nothing run: an unknown set, a bad requirement, an unknown flag, a subset asked a requirement written for the set", async () => {
  for (const argv of [["--set", "nope"], [], ["--set", "blind-2026-10-12", "--require", "12/11"], ["--set", "blind-2026-10-12", "--post"],
    ["--set", "blind-2026-10-12", "--require", "9/11", "--only", "agent-org#1063"], ["--set", "blind-2026-10-12", "--only", "agent-org#9"]]) {
    await assertRefusedWithoutReview(argv, never);
  }
});

test("main: `--jobs` bounds how many reviewers run at once", async () => {
  const inFlight = new InFlight();
  await run(["--set", "blind-2026-10-12", "--jobs", "3"], answering([]), inFlight);
  assert.equal(inFlight.max(), 3);
});
