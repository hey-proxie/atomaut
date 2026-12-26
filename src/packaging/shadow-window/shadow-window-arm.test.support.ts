/**
 * Test support: the rig the two `shadow-window-arm` test files arm and tick, and what its candidate's child answers.
 */
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { armWindow, windowTick } from "../../shadow-window-program.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { StandIn } from "../../lib/stand-ins/stand-in-programs.test.support.types.ts";
import type { CandidateArguments, Rig, RigBody, RunOverrides } from "./shadow-window-arm.types.ts";

export const MINUTE = 60_000;
export const TICK = 2 * MINUTE;
export const T0 = Date.parse("2026-10-02T12:00:00Z");
export const TIMER = "a11ign-shadow-window.timer";

const DECIDE = "(args) => args.rows.map((r) => ({ causeKey: `row:${r}`, cause: 'ready-row', session: 's', subject: r, discriminator: 'd', prompt: 'p' }))";

/**
 * What the rig's candidate answers, run here: {@link DECIDE} over the args the child is handed. `shadow-window-arm.e2e.test.ts` compares it with the real child.
 * @param asked the program asked for
 */
export const candidateStandIn: StandIn = (asked) => {
  if (asked.file !== basename(process.execPath) || !asked.args.includes("--candidate-child")) return undefined;
  const { rows } = JSON.parse(asked.input) as CandidateArguments;
  return { stdout: JSON.stringify(rows.map((row) => ({ causeKey: `row:${row}`, cause: "ready-row", session: "s", subject: row, discriminator: "d", prompt: "p" }))) };
};

export function withRig(body: RigBody) {
  body(rig());
}

/** A live state directory, a candidate checkout and a tool whose gate closure matches it, and a stub `disableTimer` that records its calls. */
function rig(): Rig {
  const root = realpathSync(temporaryDirectory("a11y-shadow-arm-"));
  const live = join(root, "live");
  mkdirSync(join(live, "shadow-reads"), { recursive: true });
  writeFileSync(join(live, "wake-ledger"), "line-1\n");
  const gate = `import { helper } from "./lib/helper.mjs";\nexport const decide = (args) => helper(${DECIDE})(args);\n`;
  for (const base of [join(root, "candidate"), join(root, "runner")]) {
    writeGateClosure(base, gate);
  }
  return { root, live, copy: join(root, "copy"), record: join(root, "out", "diff.jsonl"), candidate: join(root, "candidate", "src", "work-gate.ts"),
    tool: join(root, "runner"), stopped: [] };
}

function writeGateClosure(base: string, gate: string): void {
  mkdirSync(join(base, "src", "lib"), { recursive: true });
  writeFileSync(join(base, "src", "work-gate.ts"), gate);
  writeFileSync(join(base, "src", "lib", "helper.mjs"), "export const helper = (decide) => decide;\n");
  writeFileSync(join(base, "src", "unrelated.mjs"), "export const x = 1;\n");
}

/**
 * The marker is made by `armWindow` itself, never written by hand, so the writer and the reader cannot drift.
 * @param fixture the rig whose live directory is armed
 * @param now the clock the arming reads
 */
export const arm = (fixture: Rig, now = new Date(T0)) => armWindow({ liveDir: fixture.live, copyDir: fixture.copy, recordPath: fixture.record, candidate: fixture.candidate, toolRoot: fixture.tool, now,
  headOf: (root: string) => (root === fixture.tool ? "tool-sha" : "cand-sha") });

export const writeTick = (live: string, tickMs: number) => writeFileSync(join(live, "shadow-reads", `${tickMs}.json`),
  JSON.stringify({ tick: tickMs, args: { rows: ["a"] }, orders: [{ causeKey: "row:a", cause: "ready-row", session: "s", subject: "a", discriminator: "d", prompt: "p" }] }));

export const run = (fixture: Rig, now: Date, extra: RunOverrides = {}) => windowTick({
  liveDir: fixture.live, copyDir: fixture.copy, recordPath: fixture.record, candidate: fixture.candidate, timerUnit: TIMER, now, bootId: "boot-a",
  disableTimer: (unit: string) => void fixture.stopped.push(unit), ...extra });
