/** Test support: the scratch live directory, the candidate modules and the ticks that `shadow-window.test.ts` and its end-to-end file run over. */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { READS_DIR } from "../../shadow-window-program.ts";
import { encodeShadowValue } from "../../readings/shadow-reads.ts";
import type { ClosingsTickOptions, LineReader, Rig, RigBody } from "./shadow-window.test.support.types.ts";

/**
 * The order `decide` makes for a row in these fixtures; the candidate fixtures below make the same one.
 * @param row the row's number, used as the order's subject
 */
export const orderFor = (row: string) => ({ causeKey: `row:${row}`, cause: "ready-row", session: "s", subject: row, discriminator: "d", prompt: "p" });
const DECIDE = "(args) => args.rows.map((r) => ({ causeKey: `row:${r}`, cause: 'ready-row', session: 's', subject: r, discriminator: 'd', prompt: 'p' }))";

/**
 * The candidate modules the rig writes, each a `decide` the runner calls over the copy. `needsClosingsMap` calls `closings.get` on a Map, as `blockerClearedOrders` does: a Map flattened to `{}` makes it throw, and an empty one drops the order.
 */
export const CANDIDATES = {
  identical: `export const decide = ${DECIDE};`,
  dropsFirst: `export const decide = (args) => (${DECIDE})(args).slice(1);`,
  exitsThree: "export function decide() { process.exit(3); }",
  throws: "export function decide() { throw new Error('candidate blew up'); }",
  notOrders: "export function decide() { return { not: 'an array' }; }",
  needsClosingsMap: `export function decide(args) {
  const clearedAt = args.closings.get("2849");
  return clearedAt === undefined ? [] : [{ causeKey: "blocker-cleared:2849", cause: "blocker-cleared", session: "s", subject: "2849", discriminator: clearedAt, prompt: "p" }];
}`,
  readsCopyLedger: String.raw`import { readFileSync } from "node:fs";
export function decide() {
  const dir = process.env.A11IGN_SHADOW_STATE_DIR;
  return readFileSync(dir + "/wake-ledger", "utf8").split("\n").filter(Boolean)
    .map((l) => ({ causeKey: "ledger:" + l, cause: "ledger", session: "s", subject: l, discriminator: "d", prompt: "p" }));
}`,
};

/**
 * `writeTick` for each `[tick, rows]` pair, in the order given.
 * @param live the live state directory to write into
 * @param ticks the pairs: a tick's UTC milliseconds and the rows it decided
 */
export function writeTicks(live: string, ticks: [number, string[]][]) {
  for (const [tickMs, rows] of ticks) writeTick(live, tickMs, rows);
}

/**
 * Write one tick the way the live tick leaves it.
 * @param live the live state directory to write into
 * @param tickMs the tick's UTC milliseconds, which name its file
 * @param rows the rows the tick decided
 */
export function writeTick(live: string, tickMs: number, rows: string[]) {
  writeFileSync(join(live, READS_DIR, `${tickMs}.json`), JSON.stringify({ tick: tickMs, args: { rows }, orders: rows.map(orderFor) }));
}

/**
 * Every file under `dir`, by relative path, with its bytes -- recursive, because the live directory has subdirectories.
 * @param directory the directory to read
 * @param prefix the relative path already reached, prepended to each name
 */
export function tree(directory: string, prefix = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of readdirSync(directory)) {
    const full = join(directory, name);
    if (statSync(full).isDirectory()) Object.assign(out, tree(full, `${prefix}${name}/`));
    else out[`${prefix}${name}`] = readFileSync(full, "utf8");
  }
  return out;
}

export const lines = (path: string, read: LineReader = JSON.parse) =>readFileSync(path, "utf8").split("\n").filter(Boolean).map((line) => read(line));
export const T1 = Date.UTC(2026, 9, 1, 8, 0, 0);
export const MINUTE = 60_000;

export function withRig(body: RigBody) {
  const fixture = rig();
  try { body(fixture); } finally { rmSync(fixture.root, { recursive: true, force: true }); }
}

/** A live state directory shaped like the real one (files, a subdirectory), a copy path, a record path, and candidate modules. */
export function rig(): Rig {
  const made = mkdtempSync(join(tmpdir(), "a11y-shadow-window-"));
  const root = realpathSync(made);
  const live = liveDirectoryIn(root);
  const candidate = (name: keyof typeof CANDIDATES) => {
    const path = join(root, `${name}.mjs`);
    writeFileSync(path, CANDIDATES[name]);
    return path;
  };
  return { root, live, copy: join(root, "copy"), record: join(root, "out", "diff.jsonl"), candidate };
}

/**
 * The live state directory of a rig, made and filled.
 * @param root the rig's directory
 */
function liveDirectoryIn(root: string): string {
  const live = join(root, "live");
  mkdirSync(join(live, READS_DIR), { recursive: true });
  mkdirSync(join(live, "reviewer-absences"));
  writeFileSync(join(live, "wake-ledger"), "line-1\n");
  writeFileSync(join(live, "claim-stalls.json"), "{}\n");
  writeFileSync(join(live, "reviewer-absences", "reviewer-7"), "absent\n");
  return live;
}

/**
 * A tick whose `args` carries a Map with a blocker clearing, written by the tap's own encoder when tagged, or by the bare `JSON.stringify` the tap used before.
 * @param live the live state directory to write into
 * @param given the tick's options
 * @param given.tagged whether the args go through the tap's own encoder
 */
export function writeClosingsTick(live: string, { tagged }: ClosingsTickOptions) {
  const arguments_ = { closings: new Map([["2849", "2026-10-01T09:41:00Z"]]) };
  const orders = [{ causeKey: "blocker-cleared:2849", cause: "blocker-cleared", session: "s", subject: "2849", discriminator: "2026-10-01T09:41:00Z", prompt: "p" }];
  const written = tagged ? encodeShadowValue(arguments_).encoded : arguments_;
  writeFileSync(join(live, READS_DIR, `${T1}.json`), JSON.stringify({ tick: T1, args: written, orders }));
}
