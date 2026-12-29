/** What the three runs of a file say (HEY-441), from plain data: a count that moves with the machine's speed, or a test that fails only when slow. */
import type { FileReadings, Finding, JudgedReading, Mode, Reading } from "./judge.types.ts";

/** How far a file's count of started programs may differ from its normal run. */
export const PROGRAMS_APART = 2;

const RUN_NAMES: Record<Mode, string> = { normal: "the normal run", late: "the run with programs ended late", slow: "the run on a slow core" };
const ADVICE = "Stand in for the programs, as #2898 did, or wait for a state and not for a time.";

const resultOf = ({ passed }: Reading): string => (passed ? "passed" : "failed");

const isJudged = (run: [Mode, Reading]): run is [Mode, JudgedReading] => run[1].passed !== undefined && run[1].programs !== undefined;

/**
 * One finding for each thing the runs of a file say against it, none for a file that does not depend on speed.
 * @param readings the file and what each run said of it
 */
export function judgeFile(readings: FileReadings): Finding[] {
  const { file } = readings;
  if (readings.normal.passed === false) return [{ level: "skipped", text: `${file}: fails in the normal run too, so it is left to the \`suite\` job.` }];
  const runs = runsOf(readings);
  const unjudged = runs.filter((run) => !isJudged(run));
  if (unjudged.length > 0) return unjudged.map(([mode]) => ({ level: "red", text: `${file}: could not judge it, ${RUN_NAMES[mode]} wrote no result or no count of its programs.` }));
  const [[, normal], ...others] = runs.filter(isJudged);
  return others.flatMap((run) => against(file, normal, run));
}

function runsOf({ normal, late, slow }: FileReadings): [Mode, Reading][] {
  return ([["normal", normal], ["late", late], ["slow", slow]] as const).flatMap(([mode, reading]) => (reading === undefined ? [] : [[mode, reading]]));
}

function against(file: string, normal: JudgedReading, [mode, reading]: [Mode, JudgedReading]): Finding[] {
  const failed = reading.passed ? [] : [`${file}: ${resultOf(normal)} in the normal run and ${resultOf(reading)} in ${RUN_NAMES[mode]}. ${ADVICE}`];
  const moved = Math.abs(reading.programs - normal.programs) > PROGRAMS_APART
    ? [`${file}: started ${normal.programs} programs in the normal run and ${reading.programs} in ${RUN_NAMES[mode]}. ${ADVICE}`]
    : [];
  return [...failed, ...moved].map((text) => ({ level: "red", text }));
}
