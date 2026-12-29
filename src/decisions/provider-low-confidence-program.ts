/**
 * Host modules are imported when a command needs them, not at the top, because those modules resolve the host's checkout on import.
 */
import { flagValue, refuseUnknownFlags } from "../lib/cli-flags.ts";
import type { ConfidenceReading } from "./provider-confidence.types.ts";
import type { FilingIo } from "./provider-low-confidence.types.ts";
import { cannotAsk,EXIT } from "./provider-low-confidence-program/command-exits.ts";
import { day, number, percent } from "./provider-low-confidence-program/figures.ts";
import { candidates, fileLowConfidence } from "./provider-low-confidence-program/filing.ts";
import { liveReading, liveTracker, liveUses,NO_PROVIDER } from "./provider-low-confidence-program/host-reads.ts";
import { improvementTitle } from "./provider-low-confidence-program/improvement-row.ts";
import { MIN_DECISIONS, MIN_UNDER_FLOOR_SHARE, questionVerdict } from "./provider-low-confidence-program/low-questions.ts";

export async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  refuseUnknownFlags(["--since", "--since=", "--log=", "--question=", "--file", "--session=", "--repo="], { entry: new URL("provider-low-confidence.ts", import.meta.url).href, command: "node src/decisions/provider-low-confidence.ts" });
  const reading = await liveReading(process.argv);
  const key = flagValue(argv, "question");
  if (key !== undefined) printCheck(reading, key);
  const uses = await liveUses();
  if (uses.size === 0) exitNoProvider();
  await runModeOf(argv, reading, { uses, ...(await liveTracker(argv)) });
  process.exit(EXIT.OK);
}

function exitNoProvider(): never {
  process.stdout.write(`${NO_PROVIDER}\n`);
  return process.exit(EXIT.OK);
}

async function runModeOf(argv: readonly string[], reading: ConfidenceReading, io: Pick<FilingIo, "uses" | "run" | "repo">): Promise<void> {
  if (argv.includes("--file")) await fileMode(argv, reading, io);
  else process.stdout.write(`${describePlan(reading, candidates(reading, io))}\n`);
}

async function fileMode(argv: readonly string[], reading: ConfidenceReading, io: Pick<FilingIo, "uses" | "run" | "repo">): Promise<void> {
  const session = flagValue(argv, "session");
  if (session === undefined) cannotAsk("--file takes --session=<you>: a row filed as nobody has no owner to ask.");
  const { runRowFile } = await import("../failures/class-repeat-program.ts");
  process.stdout.write(`${JSON.stringify(fileLowConfidence(reading, { ...io, fileRow: runRowFile, session }), null, 2)}\n`);
}

/**
 * What a run would file, one line a question, with the title; `--file` is what files it.
 *
 * @param reading the decision log's reading for the window
 * @param plan the questions to file and the ones held back
 */
function describePlan(reading: ConfidenceReading, plan: ReturnType<typeof candidates>): string {
  if (plan.file.length === 0 && Object.keys(plan.skipped).length === 0) return `No question is under the floor on more than ${percent(MIN_UNDER_FLOOR_SHARE)} of at least ${MIN_DECISIONS} decisions: nothing to file.`;
  const lines = [
    ...plan.file.map((row) => `WOULD FILE: ${improvementTitle(row)} (${row.underFloor} of ${row.asked}, ${percent(row.underFloorShare)}; mean ${number(row.meanConfidence)}, median ${number(row.medianConfidence)})`),
    ...Object.entries(plan.skipped).map(([key, outcome]) => `NOT FILED: ${key}: ${"skipped" in outcome ? outcome.skipped : ("refused" in outcome ? outcome.refused : "")}`),
  ];
  return [`Provider low confidence, ${day(reading.since)} to ${day(reading.until)}`, "", ...lines].join("\n");
}

function printCheck(reading: ConfidenceReading, key: string): never {
  const { verdict, row } = questionVerdict(reading, key);
  const figures = row === undefined ? "it was not asked in the window" : `${row.underFloor} of ${row.asked} under the floor (${percent(row.underFloorShare)})`;
  process.stdout.write(`${key}: ${verdict}: ${figures}. The bar is more than ${percent(MIN_UNDER_FLOOR_SHARE)} of at least ${MIN_DECISIONS}.\n`);
  return process.exit(verdict === "settled" ? EXIT.OK : (verdict === "still-low" ? EXIT.STILL_LOW : EXIT.CANNOT_ASK));
}
