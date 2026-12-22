/**
 * Split out of `src/packaging/shadow-window-arm.test.ts` so the test file and its support stay within 500 lines (max-lines burndown).
 * Moved: DECIDE, MINUTE, REPO_SRC, RUNNER, Rig, SKIP_FIXTURE, T0, TICK, TIMER, TODAYS_WORK_TICK_SHA, arm, cli, directives, lastTwo, plainHost, rig, run, sha256, shippedUnitText, succeeds, withRig, writeRecord, writeTick.
 */
// @ts-check

import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  shippedUnitText as real_shippedUnitText,
} from "../host-units/shipped-unit-texts-and-declarations.ts";
import { armWindow, readRecordRows, windowTick } from "../shadow-window.ts";
import { homeHostConfig } from "../host-config.ts";
import { trackedTopLevelDirs } from "../region-paths.ts";

export const RUNNER = fileURLToPath(new URL("../shadow-window.ts", import.meta.url));

export const REPO_SRC = fileURLToPath(new URL("..", import.meta.url));

export const MINUTE = 60_000;

export const TICK = 2 * MINUTE;

export const T0 = Date.parse("2026-10-02T12:00:00Z");

export const TIMER = "a11ign-shadow-window.timer";

export const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

export /** The digest of the work-tick unit the host runs today, restated from `host-tool-install.test.ts` so this file's claim is checkable alone. */
const TODAYS_WORK_TICK_SHA = "1b1e446961eda27b22f54163c9c52370119a722b5093d3aebb396661551be6f9"; // #2974: the pnpm line; #920: `CPUWeight=400`; the plain rendering, see `plainHost`

export /** a11ign's host with no `tool`, so the digest above is of the template whether or not the cut has set the key. */
const plainHost = (() => {
  const plain: Record<string, unknown> = { ...homeHostConfig() };
  delete plain.tool;
  return Object.freeze(plain);
})() as never;

export /** `shippedUnitText` on the plain host by default: with `tool` set it reads the host's ABSOLUTE `checkout`, which no CI runner has (#3027). */
const shippedUnitText = (unit: string, deps: Record<string, unknown> = {}): string | null =>
  real_shippedUnitText(unit, { host: plainHost, ...deps });

export /** What systemd reads out of a unit's non-comment lines. */
const directives = (unit: string) => unit.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("#"));

export /** #1650: these subtests assert the shadow pair and the live work-tick pair under a11ign's `a11ign-` unit prefix (docs/project-tree-dependency.md, row 1650). The fixture's `units.prefix` is `fixture-`, so the shipped units are `fixture-*` and no `a11ign-*` unit exists to read or install. */
const SKIP_FIXTURE = trackedTopLevelDirs().includes("packages") ? false
  : "the fixture's units.prefix is fixture-, so the shipped units are fixture-* and no a11ign-* unit exists: these subtests assert the a11ign-shadow-window and a11ign-work-tick units that only a11ign's prefix ships";

export /** systemd's rule for whether an exit status is a success: 0, plus the listed statuses. */
function succeeds(unit: string, status: number): boolean {
  const listed = /^SuccessExitStatus=(.*)$/m.exec(unit)?.[1].split(/\s+/).map(Number) ?? [];
  return status === 0 || listed.includes(status);
}

export const DECIDE = "(args) => args.rows.map((r) => ({ causeKey: `row:${r}`, cause: 'ready-row', session: 's', subject: r, discriminator: 'd', prompt: 'p' }))";

export type Rig = { root: string; live: string; copy: string; record: string; candidate: string; tool: string; stopped: string[] };

export function withRig(body: (fixture: Rig) => void) {
  const fixture = rig();
  try {
    body(fixture);
  } finally {
    rmSync(fixture.root, { recursive: true, force: true });
  }
}

export /** A live state directory, a candidate checkout and a tool whose gate closure matches it, and a stub `disableTimer` that records its calls. */
function rig(): Rig {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "a11y-shadow-arm-")));
  const live = join(root, "live");
  mkdirSync(join(live, "shadow-reads"), { recursive: true });
  writeFileSync(join(live, "wake-ledger"), "line-1\n");
  const gate = `import { helper } from "./lib/helper.mjs";\nexport const decide = (args) => helper(${DECIDE})(args);\n`;
  for (const base of [join(root, "candidate"), join(root, "runner")]) {
    mkdirSync(join(base, "src", "lib"), { recursive: true });
    writeFileSync(join(base, "src", "work-gate.ts"), gate);
    writeFileSync(join(base, "src", "lib", "helper.mjs"), "export const helper = (decide) => decide;\n");
    writeFileSync(join(base, "src", "unrelated.mjs"), "export const x = 1;\n");
  }
  return { root, live, copy: join(root, "copy"), record: join(root, "out", "diff.jsonl"), candidate: join(root, "candidate", "src", "work-gate.ts"),
    tool: join(root, "runner"), stopped: [] };
}

export const arm = (fixture: Rig, now = new Date(T0)) => armWindow({ liveDir: fixture.live, copyDir: fixture.copy, recordPath: fixture.record, candidate: fixture.candidate, toolRoot: fixture.tool, now,
  headOf: (root: string) => (root === fixture.tool ? "tool-sha" : "cand-sha") });

export const writeTick = (live: string, tickMs: number) => writeFileSync(join(live, "shadow-reads", `${tickMs}.json`),
  JSON.stringify({ tick: tickMs, args: { rows: ["a"] }, orders: [{ causeKey: "row:a", cause: "ready-row", session: "s", subject: "a", discriminator: "d", prompt: "p" }] }));

export /** A record of `count` ticks at the live cadence from T0, in the shape a run writes them. */
function writeRecord(record: string, count: number, bootId = "boot-a") {
  mkdirSync(join(record, ".."), { recursive: true });
  const rows = Array.from({ length: count }, (_, i) => ({ tick: T0 + i * TICK, tickMs: T0 + i * TICK, utc: new Date(T0 + i * TICK).toISOString(), differences: [], bootId }));
  writeFileSync(record, rows.map((row) => `${JSON.stringify(row)}\n`).join(""));
}

export const run = (fixture: Rig, now: Date, extra: { bootId?: string | null; disableTimer?: (unit: string) => void } = {}) => windowTick({
  liveDir: fixture.live, copyDir: fixture.copy, recordPath: fixture.record, candidate: fixture.candidate, timerUnit: TIMER, now, bootId: "boot-a",
  disableTimer: (unit: string) => void fixture.stopped.push(unit), ...extra });

export const lastTwo = (record: string) => readRecordRows(record).slice(-2);

export /** The runner inherits `ATOMAUT_HOST`: blanking it made the child resolve its project by counting directories up from `src`, which standalone is the home directory (#3098). */
function cli(fixture: Rig, ...flags: string[]) {
  return spawnSync(process.execPath, [RUNNER, `--live-dir=${fixture.live}`, `--copy-dir=${fixture.copy}`, `--record=${fixture.record}`, `--candidate=${fixture.candidate}`, ...flags],
    { encoding: "utf8" });
}
