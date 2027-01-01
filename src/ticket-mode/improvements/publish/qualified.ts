/**
 * Whether a proposal may be published, from the files of its folder and its line of the ledger (HEY-642). No stored verdict is trusted: it is worked out again from `results.json` and
 * `plan.json`. It starts no program and reaches nothing.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { compareResults } from "../../../ticket-eval/compare-results.ts";
import { parsePlan, planHash } from "../../../ticket-eval/plan.ts";
import { parseResults } from "../../../ticket-eval/results.ts";
import { improvementsDirectory } from "../folders.ts";
import { attemptsOf, readLedger } from "../ledger.ts";
import type { Attempt } from "../ledger.types.ts";
import type { Proposal } from "../propose.types.ts";
import { endingOf } from "../verdict.ts";
import type { Qualified } from "./publish.types.ts";

/** A proposal's name: its time and process, so never a path. */
const NAME = /^[\w-]+$/;

/** The proposal `id` under `stateDirectory`, its results judged again with `floor` the plan its own may be no laxer than. THROWS why it does not qualify. */
export function qualified(stateDirectory: string, id: string, floor: string): Qualified {
  const attempt = attemptNamed(stateDirectory, id);
  const folder = join(improvementsDirectory(stateDirectory), id);
  return { folder, attempt, ...confirmedBy(attempt, judgedAgain(folder, floor)) };
}

/** `judged`, once the ledger has its `attempt` as qualified too. */
function confirmedBy<Judged>(attempt: Attempt, judged: Judged): Judged {
  if (attempt.end?.verdict !== "qualified") throw new Error(`not published: the ledger does not have attempt ${attempt.id} as qualified`);
  return judged;
}

/** The proposal of `folder` with its results, once they qualify under its plan and `floor`. */
function judgedAgain(folder: string, floor: string): Pick<Qualified, "proposal" | "results" | "comparison"> {
  const proposal = JSON.parse(textIn(folder, "proposal.json")) as Proposal;
  if (!existsSync(join(folder, "results.json"))) throw new Error(`not published: no trial ran (${proposal.reason})`);
  const results = parseResults(textIn(folder, "results.json"));
  const plan = parsePlan(textIn(folder, "plan.json"));
  if (results.planSha !== planHash(plan)) throw new Error("not published: plan.json is not the plan the results were made under");
  const comparison = compareResults(results, plan);
  const { verdict, reason } = endingOf(comparison, parsePlan(floor));
  if (verdict !== "qualified") throw new Error(`not published: ${verdict}: ${reason}`);
  return { proposal, results, comparison };
}

function attemptNamed(stateDirectory: string, id: string): Attempt {
  const attempts = NAME.test(id) ? attemptsOf(readLedger(stateDirectory)) : [];
  const attempt = attempts.find((each) => each.id === id);
  if (attempt === undefined) throw new Error(`no attempt ${id}: see \`atomaut improve list\``);
  return attempt;
}

function textIn(folder: string, name: string): string {
  const path = join(folder, name);
  if (!existsSync(path)) throw new Error(`not published: ${path} is not there (folders are removed after 180 days)`);
  return readFileSync(path, "utf8");
}
