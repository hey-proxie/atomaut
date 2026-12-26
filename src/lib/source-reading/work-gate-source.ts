// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- reads source files from disk; nothing here reaches `gh`, `herdr` or `git`
import { moduleSource } from "./source-text-reads.ts";

/** The gate's one pass, top down: the entry, the lanes it reads in order, the decision, the other scopes and what it prints. */
const TICK_FUNCTIONS = ["main", "readGateTick", "readFirstLanes", "readHomeLanes", "readWaitState", "readOpenRowsOf", "readFollowUpsOf", "readTrackerRows", "decideTick", "readOtherTicks",
  "performTickOrders", "emitTick"];

/**
 * The text of the gate's own tick in `source`: `main` and the steps of its one pass (`TICK_FUNCTIONS`), each from its declaration to
 * its closing brace. A test that pins what the tick calls reads this, not "everything after `main`", which also holds the definitions of the
 * functions the tick calls once each function stands below its caller (@hey-proxie/clean-code-lint's `stepdown-order`).
 *
 * @param source the gate's source text, as `workGateSource` returns it
 */
export function gateTickSource(source: string = workGateSource()): string {
  return TICK_FUNCTIONS.map((name) => topLevelFunctionText(source, name)).join("\n");
}

/**
 * `src/work-gate.ts`, then each file under `src/work-gate/`, joined with a newline. A reader uses this in place of reading the one file, so moving
 * code from the entry into `src/work-gate/` does not move it out of what the tests read. Test files under `src/work-gate/` and neighbours such as
 * `work-gate-lane-reads.ts` stay out, so a count or an absence pinned on the gate does not see the pin's own text.
 *
 * @param sourceDirectory the src folder to read from, for a test that builds a fixture tree; the real gate's callers pass nothing
 */
export function workGateSource(sourceDirectory?: string): string {
  return moduleSource("work-gate.ts", sourceDirectory);
}

/**
 * The text of the top-level function `name` in `source`, from `function name(` (exported or not) to the first line that is only `}`; a name with no such function throws.
 *
 * @param source the source text to search
 * @param name the function's name
 */
function topLevelFunctionText(source: string, name: string): string {
  const start = Math.max(source.indexOf(`\nfunction ${name}(`), source.indexOf(`\nexport function ${name}(`));
  if (start === -1) throw new Error(`the gate's source has no top-level function ${name}`);
  return source.slice(start, source.indexOf("\n}\n", start) + 3);
}
