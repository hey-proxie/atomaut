// @ts-check
/**
 * It reads only the one workflow the project declares, and fixes no schedule.
 */
import { flagValue, refuseUnknownFlags } from "../lib/cli-flags.ts";
import type { DeclaredTracker, DeclaredTrackers, Reading, RepositoryReading } from "./ci-health-liveness.types.ts";
import { declaredByProject } from "./ci-health-liveness/declaration.ts";
import { readFacts } from "./ci-health-liveness/facts.ts";
import { ciHealthOrders, exitFor, readingLine } from "./ci-health-liveness/reading-output.ts";
import { cannotTell, ciHealthLiveness } from "./ci-health-liveness/verdict.ts";

export function main(): number {
  refuseUnknownFlags(["--repo=", "--workflow=", "--issue="], { entry: new URL("../commands/ci/ci-health-liveness-cli.ts", import.meta.url).href, command: "node src/commands/ci/ci-health-liveness-cli.ts" });
  const readings = readCiHealthAll(declaredByFlags(), new Date());
  const isSeveral = readings.length > 1;
  for (const { repo, reading } of readings) logReading(reading, isSeveral ? repo : "");
  return exitFor(readings.map(({ reading }) => reading));
}

function logReading(reading: Reading, named: string) {
  console.log(readingLine(reading, named));
  for (const order of ciHealthOrders(reading, named)) console.log(`gate offer to ${order.session} [${order.causeKey}]: ${order.prompt.split("\n", 1)[0]}`);
}

/**
 * The three flags together override the declaration, so a live reading needs no edit to the project's declaration.
 */
function declaredByFlags(): DeclaredTrackers {
  const [repository, workflow, issue] = ["repo", "workflow", "issue"].map((name) => flagValue(process.argv.slice(2), name));
  if (repository === undefined && workflow === undefined && issue === undefined) return declaredByProject();
  const isMissingFlag = !repository || !workflow || !/^[1-9]\d*$/.test(issue ?? "");
  if (isMissingFlag) return { refusal: "the flags (--repo, --workflow and --issue must be given together, the issue a positive integer)" };
  return { declared: [{ repo: repository, workflow, issue: Number(issue) }] };
}

/**
 * One reading per declared tracker, in declaration order. A tracker whose lookup fails is CANNOT TELL for THAT tracker, and the others are read all the same:
 * a refusal on one repository is never allowed to hide another's verdict.
 * @param where the declared trackers, or the refusal that stands in for them
 * @param now the instant the readings are taken at
 * @returns one reading per tracker; `repo` is `""` for a refusal, which belongs to no tracker
 */
export function readCiHealthAll(where: DeclaredTrackers, now: Date): RepositoryReading[] {
  if ("refusal" in where) return [{ repo: "", reading: readCiHealth(where, now) }];
  return where.declared.map((declared) => {
    try {
      return { repo: declared.repo, reading: readCiHealth({ declared }, now) };
    } catch (error) {
      return { repo: declared.repo, reading: cannotTell([`the lookup in ${declared.repo} (${Error.isError(error) ? error.message.split("\n", 1)[0] : String(error)})`]) };
    }
  });
}

/**
 * The whole reading: declared or flagged facts in, one `Reading` out. Never throws for a failed lookup.
 * @param where the declared facts, or the refusal that stands in for them
 * @param now the instant the reading is taken at
 */
export function readCiHealth(where: DeclaredTracker, now: Date): Reading {
  if ("refusal" in where) return cannotTell([where.refusal]);
  return ciHealthLiveness({ now, ...readFacts(where.declared, now) });
}
