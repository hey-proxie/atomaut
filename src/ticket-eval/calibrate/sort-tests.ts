/**
 * Which group each test of a case falls in, from one run of the merged solution and one of the untouched base. PURE.
 *
 * | group | merged solution | untouched base | use |
 * |---|---|---|---|
 * | target | passed | failed, skipped or not there | must pass in a trial |
 * | guard | passed | passed | must pass in a trial |
 * | set aside | failed, skipped or unsteady | any | not used, counted and named |
 */
import type { SetAside, TestId, TestRun } from "../run/scoring/scoring.types.ts";
import { keyOf } from "../run/scoring/test-report.ts";
import type { Sorted, Sorting, Trees } from "./calibrate.types.ts";

const order = (a: TestId, b: TestId): number => a.file.localeCompare(b.file) || a.title.localeCompare(b.title);

/** The tests whose result differs between the `first` and the `second` runs of either tree. */
export function unsteadyTests(first: Trees<TestRun>, second: Trees<TestRun>): Set<string> {
  const changed = (before: TestRun, after: TestRun) => [...before.keys(), ...after.keys()].filter((key) => before.get(key)?.status !== after.get(key)?.status);
  return new Set([...changed(first.merged, second.merged), ...changed(first.base, second.base)]);
}

export function sortTests({ merged, base, heldOutFiles, unsteady }: Sorting): Sorted {
  const targets: TestId[] = [];
  const guards: TestId[] = [];
  const setAside: SetAside[] = silentFiles(heldOutFiles, merged);
  for (const [key, { file, title, status }] of singleTests(merged)) {
    if (unsteady.has(key)) setAside.push({ file, title, kind: "unsteady" });
    else if (status === "passed") (base.get(key)?.status === "passed" ? guards : targets).push({ file, title });
    else setAside.push({ file, title, kind: status });
  }
  setAside.push(...goneFrom(merged, base, unsteady));
  return { targets: targets.toSorted(order), guards: guards.toSorted(order), setAside: setAside.toSorted(order), cleanFiles: cleanFilesOf(merged, unsteady) };
}

/** `sorted`, each set-aside test with the error line of the first of `runs` that has one for it. */
export function withErrorLines(sorted: Sorted, runs: readonly TestRun[]): Sorted {
  return { ...sorted, setAside: sorted.setAside.map((test) => ({ ...test, ...errorAmong(keyOf(test), runs) })) };
}

function errorAmong(key: string, runs: readonly TestRun[]): Pick<SetAside, "error"> {
  const error = runs.map((run) => run.get(key)?.error).find((line) => line !== undefined);
  return error === undefined ? {} : { error };
}

const singleTests = (merged: TestRun) => [...merged].filter(([, { title }]) => title !== "");

/** The files the `merged` solution passed as a whole, the `unsteady` ones left out. */
function cleanFilesOf(merged: TestRun, unsteady: ReadonlySet<string>): string[] {
  const clean = [...merged].filter(([key, { title, status }]) => title === "" && status === "passed" && !unsteady.has(key));
  return clean.map(([, { file }]) => file).toSorted((a, b) => a.localeCompare(b));
}

/** A file the `merged` solution reports no test of did not load, or the runner leaves it out: each of `heldOutFiles`, and any file that failed so, is set aside as a whole. */
function silentFiles(heldOutFiles: readonly string[], merged: TestRun): SetAside[] {
  const reported = new Set(merged.values().filter(({ title }) => title !== "").map(({ file }) => file));
  const failed = merged.values().filter(({ file, title, status }) => title === "" && file !== "" && status === "failed").map(({ file }) => file);
  return [...new Set([...heldOutFiles, ...failed])].filter((file) => !reported.has(file)).map((file) => ({ file, title: "", kind: "failed" }));
}

/** The `unsteady` tests the `merged` solution's first run did not report, though the `base` did. */
function goneFrom(merged: TestRun, base: TestRun, unsteady: ReadonlySet<string>): SetAside[] {
  return [...unsteady].filter((key) => !merged.has(key) && (base.get(key)?.title ?? "") !== "").map((key) => {
    const { file, title } = base.get(key) as TestId;
    return { file, title, kind: "unsteady" };
  });
}
