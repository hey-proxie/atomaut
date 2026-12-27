/** A group's files run one at a time, judged, then the host checked for what they left (HEY-474). */
import { judgeRun } from "./judge.ts";
import { findLeftovers } from "./leftovers.ts";
import type { GroupRun } from "./run.types.ts";

/**
 * Runs `files`, saying every finding; `true` when nothing is red.
 * @param group the files and how they are run
 * @param group.files the files to run
 * @param group.runFile runs one file
 * @param group.readListings reads what the host holds afterwards
 * @param group.say prints a line
 */
export function runGroup({ files, runFile, readListings, say }: GroupRun): boolean {
  const failures = files.flatMap((file) => judgeRun(runFile(file)));
  for (const failure of failures) say(`::error::${failure}`);
  const leftovers = findLeftovers(readListings());
  for (const leftover of leftovers) say(`::error::leftover: ${leftover}`);
  if (leftovers.length === 0) say("leftovers: no unit, no docker object and no error line left behind");
  return failures.length === 0 && leftovers.length === 0;
}
