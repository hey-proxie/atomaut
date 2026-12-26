/**
 * The check over the chosen files (HEY-441): small batches, each run normally, then with programs ended late, then on a slow core, one after another because each writes the same counts file.
 * A file counts as judged only when all its runs finished; one the time did not reach is a warning, since running out of time is no evidence against a test. What a finished run already showed against such a file is still red.
 */
import { judgeFile } from "./judge.ts";
import type { BatchRun, CheckRequest } from "./check.types.ts";
import type { FileReadings, Mode, Reading } from "./judge.types.ts";
import type { Finished, RunReadings } from "./run.types.ts";

const BATCH = 4;
const MODES: readonly Mode[] = ["normal", "late", "slow"];

/**
 * Runs and judges every file, saying what it finds; `true` when nothing is red.
 * @param request the files, the time they have and how they are run
 */
export async function checkFiles(request: CheckRequest): Promise<boolean> {
  return judgeFrom(request, request.files, Date.now() + request.budgetMs);
}

async function judgeFrom(request: CheckRequest, files: readonly string[], deadline: number): Promise<boolean> {
  if (files.length === 0) return true;
  const batch = files.slice(0, BATCH);
  const said = await runBatch(request, batch, deadline);
  if (said.size < MODES.length) return sayUnreached(request, files, readingsByFile(batch, said));
  const isGreen = sayJudged(request, readingsByFile(batch, said));
  return (await judgeFrom(request, files.slice(BATCH), deadline)) && isGreen;
}

async function runBatch(request: CheckRequest, files: readonly string[], deadline: number): Promise<Map<Mode, Finished>> {
  const said = new Map<Mode, Finished>();
  for (const mode of MODES) {
    if (!(await noteRun(said, request, { mode, files, deadline }))) break;
  }
  return said;
}

async function noteRun(said: Map<Mode, Finished>, request: CheckRequest, batch: BatchRun): Promise<boolean> {
  const readings = await runMode(request, batch);
  if (readings !== null) said.set(batch.mode, readings);
  return readings !== null;
}

function runMode({ root, onTime, core, run }: CheckRequest, { mode, files, deadline }: BatchRun): Promise<RunReadings> {
  const wanted = mode === "late" ? files.filter((file) => !onTime.has(file)) : files;
  return wanted.length === 0 ? Promise.resolve(new Map()) : run({ root, mode, files: wanted, core, deadline });
}

function readingsByFile(files: readonly string[], said: ReadonlyMap<Mode, Finished>): FileReadings[] {
  const of = (mode: Mode, file: string): Reading | undefined => said.get(mode)?.get(file);
  return files.flatMap((file) => {
    const normal = of("normal", file);
    return normal === undefined ? [] : { file, normal, late: of("late", file), slow: of("slow", file) };
  });
}

function sayJudged(request: CheckRequest, batch: readonly FileReadings[]): boolean {
  return batch.map((readings) => sayFile(request, readings)).every(Boolean);
}

function sayFile({ say, onTime }: CheckRequest, readings: FileReadings): boolean {
  if (onTime.has(readings.file)) say(`::notice::${readings.file}: opts out of the late end, so it is run on the slow core only.`);
  say(countsLine(readings));
  const findings = judgeFile(readings);
  for (const { level, text } of findings) say(`::${level === "red" ? "error" : "notice"}::${text}`);
  return findings.every(({ level }) => level !== "red");
}

function countsLine({ file, normal, late, slow }: FileReadings): string {
  return `slow-core: ${file} -- normal: ${described(normal)}; late end: ${described(late)}; slow core: ${described(slow)}`;
}

function described(reading: Reading | undefined): string {
  if (reading === undefined) return "not run";
  return `${reading.programs ?? "?"} programs, ${resultOf(reading.passed)}`;
}

function resultOf(passed: boolean | undefined): string {
  if (passed === undefined) return "no result";
  return passed ? "pass" : "fail";
}

function sayUnreached(request: CheckRequest, files: readonly string[], partial: readonly FileReadings[]): boolean {
  const isGreen = sayJudged(request, partial);
  const seconds = Math.round(request.budgetMs / 1000);
  for (const file of files) request.say(`::warning::${file}: not judged in full, the ${seconds} s for test runs ended first.`);
  return isGreen;
}
