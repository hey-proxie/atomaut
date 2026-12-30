// @ts-check
/** Watches a windowed check each time the board looks at it: a sighting, a release, a stacked merge, the CI ledger or the loop hour decides the window, and a window that closes with no answer goes to an agent. */
import type { CheckRecord, ChecksFile } from "../checks.ts";
import { closeCheck } from "../checks.ts";
import { windowedWatchOf } from "./event-checks.ts";
import { isWindowed } from "./watch-model.ts";
import type { ObserveFacts, Step, Watch, WindowedSpec, WindowedWatch } from "./watch-model.types.ts";
import type { WatchLook } from "./window-steps.types.ts";
import { ciTotalStep, loopHourStep, releaseStep, stackStep } from "./window-steps/own-reading-steps.ts";
import { sightingStep } from "./window-steps/sighting-step.ts";

/** The file after every windowed check the board watches was looked at once: a result closes the check (failed on the first breach, passed when its window closes clean), a window that cannot say hands the check to an agent, and any other keeps its watch updated. Returns `file` itself when nothing changed. PURE over the facts.
 * @param file the board's checks
 * @param facts what the readers read
 * @param now the clock, in epoch milliseconds
 */
export function watchWindows(file: ChecksFile, facts: ObserveFacts, now: number): ChecksFile {
  let next = file;
  for (const check of Object.values(file.checks)) next = watchCheck(next, check, { facts, now });
  return next;
}

/**
 * The file after one windowed check was looked at: the check closed or handed to an agent, its watch updated, or the file as it was. PURE over the facts.
 * @param file the board's checks
 * @param check the check looked at
 * @param look what the readers read, and the clock in epoch milliseconds
 */
function watchCheck(file: ChecksFile, check: CheckRecord, look: WatchLook): ChecksFile {
  const step = watchStep(check, look.facts, look.now);
  if (step === null) return file;
  if ("close" in step) {
    const closed = closeCheck(file, check.id, { request: { ...step.close, by: "board" }, now: look.now });
    return closed.ok ? closed.file : file;
  }
  if ("handoff" in step) return { checks: { ...file.checks, [check.id]: { ...check, runner: "agent", handedOff: step.handoff } } };
  return step.watch === check.observe ? file : { checks: { ...file.checks, [check.id]: { ...check, observe: step.watch } } };
}

/**
 * What watching one windowed check comes to, or null while its change is not installed (the window has not begun) or the check is not a windowed one the board watches. PURE over the facts.
 * @param check the check to watch
 * @param facts what the readers read
 * @param now the clock, in epoch milliseconds
 */
export function watchStep(check: CheckRecord, facts: ObserveFacts, now: number): Step | null {
  const watch = windowedWatchOf(check);
  if (watch === null || isAwaitingInstall(watch, check, facts)) return null;
  const begun: WindowedWatch = watch.began === undefined ? { ...watch, began: now } : watch;
  switch (begun.spec.kind) {
    case "release-assets": { return releaseStep({ spec: begun.spec, watch: begun, facts, now }); }
    case "stack-merge": { return stackStep(begun, facts, now); }
    case "ci-total": { return ciTotalStep(begun, facts, now); }
    case "loop-hour": { return loopHourStep(begun, facts, now); }
    default: { return sightingStep({ spec: begun.spec, watch: begun, facts, now }); }
  }
}

/**
 * Whether the window of `watch` has not begun because the change of `check` does not read as installed in `facts`. PURE over the facts.
 * A window is about the release that carries its change, and the time before that release reaches this host says nothing, so the window begins when the change first reads as installed and a sighting before that is no breach.
 */
const isAwaitingInstall = (watch: Watch, check: CheckRecord, facts: ObserveFacts): boolean => watch.began === undefined && facts.installed?.(check) === false;

/**
 * Whether any open board check watches a source that is read from outside the queue, so the sweep reads it only then: the code host's workflow runs, a host's doctor, a repository's releases. PURE.
 * @param file the board's checks
 */
export const watchedSources = (file: ChecksFile): ReadonlySet<WindowedSpec["kind"]> =>
  new Set(Object.values(file.checks).flatMap((check) => {
    const watch = windowedWatchOf(check);
    return watch !== null && isWindowed(watch.spec) ? [watch.spec.kind] : [];
  }));
