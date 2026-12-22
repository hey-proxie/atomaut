/**
 * Split out of `src/work-tick-health.test.ts` so the test file and its support stay within 500 lines (max-lines burndown).
 * Moved: COST_PATH, DECLARATION, HEALTH_FACTS, HEALTH_NOW, HOME, NOW, ORG, PRELOAD, SRC, START, UNWRITTEN, commentOf, costLine, deadPid, heartbeatTo, inDir, ledgerLine, recording, sink, tickIn, variableOf.
 */
// @ts-check

import { spawnSync } from "node:child_process";
import {
  existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { HEARTBEAT_COMMENT_ID, writeHeartbeat } from "./work-tick.ts";
import { substituteCodeHost } from "./plugins/active.ts";
import { createFakeCodeHost } from "./plugins/fakes/code-host.ts";
import { fakeRow } from "./plugins/fakes/code-host-rows.ts";
import { watchedRows } from "./plugins/fakes/watched-rows.test.support.ts";
import {
  TICK_OVERRAN, TICK_RECORD_FILE, readTickRecordState, recordSlowTick, tickMarkerPath,
  type CostLine, type RecordIo,
} from "./work-tick-health.ts";

export const SRC = fileURLToPath(new URL(".", import.meta.url));

export const PRELOAD = join(SRC, "lib", "crash-exit.ts");

export const COST_PATH = "/state/agent-org/tick-cost.jsonl";

export const START = Date.parse("2026-10-04T21:40:04Z");

export /** A `tick-cost` line as `work-tick.ts` writes it, with only what the health reading reads; `wallS` is the wall in seconds. */
const costLine = (wallS: number, extra: Record<string, unknown> = {}) => ({
  at: START + wallS * 1000, wallMs: wallS * 1000, prestartMs: null, cpuMs: { self: 4000, children: 21_000 },
  phases: { startup: { wallMs: 900, cpuMs: 800 }, gate: { wallMs: wallS * 800, cpuMs: 15_000 }, wake: { wallMs: 700, cpuMs: 100 } }, ...extra,
});

export const NOW = START + 3600_000;

export /** A record sink that says what it was asked: `calls` in order, an id for `find`, and a `post` that answers `posted`. `fail` makes the named call throw like a refused `gh`. */
function sink({ found = null, posted = null, fail = null }: { found?: number | null; posted?: number | null; fail?: "find" | "post" | "edit" | null } = {}) {
  const calls: string[] = [];
  const bodies: string[] = [];
  const refuse = (name: "find" | "post" | "edit") => { if (fail === name) throw Object.assign(new Error("gh failed"), { stderr: "gh: HTTP 403: Resource not accessible\nsecond line" }); };
  const io: RecordIo = {
    find: () => { calls.push("find"); refuse("find"); return found; },
    post: (body) => { calls.push("post"); bodies.push(body); refuse("post"); return posted; },
    edit: (id, body) => { calls.push(`edit ${id}`); bodies.push(body); refuse("edit"); },
  };
  return { io, calls, bodies };
}

export /** `recordSlowTick` over a temp state file; `costLines` is what the cost file holds. Returns what it did and said. */
function recording(dir: string, line: CostLine | null, io: RecordIo | { refusal: string }, { costLines = line === null ? [] : [line], now = NOW }: { costLines?: CostLine[]; now?: number } = {}) {
  const said: string[] = [];
  const statePath = join(dir, TICK_RECORD_FILE);
  const outcome = recordSlowTick({ line, costText: costLines.map((entry) => JSON.stringify(entry)).join("\n"), now, costPath: COST_PATH, statePath, io, say: (text) => said.push(text) });
  return { outcome, said, state: readTickRecordState(statePath, now), statePath };
}

export const HEALTH_FACTS = { now: NOW, lastMergedAt: NOW - 600_000, work: null, redPrs: [], refusals: {}, drift: null, primarySince: null };

export const UNWRITTEN = { commentId: null, row: null, unwritten: { since: NOW - 30 * 60_000, why: "gh: HTTP 403" } };

export /** A pid that belonged to a process that has ended. */
function deadPid(): number {
  const ran = spawnSync(process.execPath, ["-e", "process.stdout.write(String(process.pid))"], { encoding: "utf8" });
  return Number(ran.stdout);
}

export function inDir<T>(use: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), "tick-health-"));
  try {
    return use(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export /** A tick run from a temporary `src/`, whose `wake` appends whatever it is handed to `delivered.jsonl` beside the ledger. */
function tickIn(dir: string, gate = "process.exit(0);") {
  const src = join(dir, "src");
  mkdirSync(src);
  writeFileSync(join(src, "package.json"), '{"type":"module"}'); // tsx reads a loose .ts as CommonJS without it, and a .mjs it reaches then fails on its top-level await
  const own = new Set(["work-tick.ts", "work-gate.ts", "wake.ts"]);
  for (const name of readdirSync(SRC).filter((entry) => !own.has(entry))) symlinkSync(join(SRC, name), join(src, name));
  writeFileSync(join(src, "work-tick.ts"), readFileSync(join(SRC, "work-tick.ts"), "utf8"));
  writeFileSync(join(src, "work-gate.ts"), gate);
  writeFileSync(join(src, "wake.ts"),
    `export * from ${JSON.stringify(join(SRC, "wake.ts"))};\n`
    + `import { appendFileSync, readFileSync } from "node:fs";\nimport { fileURLToPath } from "node:url";\n`
    + `if (process.argv[1] === fileURLToPath(import.meta.url)) appendFileSync(${JSON.stringify(join(dir, "delivered.jsonl"))}, readFileSync(0, "utf8"));\n`);
  mkdirSync(join(dir, "empty"));
  const ledger = join(dir, "ledger.jsonl");
  const env = (extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => {
    const base: NodeJS.ProcessEnv = { ...process.env, PATH: join(dir, "empty"), GH_CONFIG_DIR: "", ...extra }; // (#4148) none: a tick given an account directory probes GitHub and writes a read-cache under it; these tests must do neither
    delete base.INVOCATION_ID;
    return base;
  };
  const args = [`--import=${PRELOAD}`, join(src, "work-tick.ts"), `--ledger=${ledger}`];
  return {
    marker: tickMarkerPath(ledger),
    recordState: join(dirname(ledger), TICK_RECORD_FILE),
    run: (extra?: NodeJS.ProcessEnv) => spawnSync(process.execPath, args, { encoding: "utf8", cwd: dir, env: env(extra) }),
    runUntilKilled: (killAfterMs: number) => spawnSync(process.execPath, args, { encoding: "utf8", cwd: dir, env: env(), timeout: killAfterMs, killSignal: "SIGKILL" }),
    delivered: () => (existsSync(join(dir, "delivered.jsonl")) ? readFileSync(join(dir, "delivered.jsonl"), "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : []),
  };
}

export /** `writeHeartbeat` over fake trackers and the fake code host: every write it makes, and every line it says on stderr. `refuse` names a repository whose writes the code host refuses. */
function heartbeatTo(trackers: { key: string; repo: string }[], refuse: string[] = []) {
  const host = createFakeCodeHost();
  // The standing comment is a comment of the code host (id `HEARTBEAT_COMMENT_ID`): the tick edits it, never creates it.
  const standing = fakeRow(host.rowsWorld, 1);
  standing.comments.push({ id: HEARTBEAT_COMMENT_ID, body: "the standing comment", createdAt: new Date(host.rowsWorld.now()).toISOString() });
  host.rowsWorld.rows.set(1, standing);
  for (const repo of refuse) {
    for (const operation of ["writeHeartbeatVariable", "editComment"]) host.rowsWorld.failures.set(`${operation} ${repo}`, Object.assign(new Error("boom"), { stderr: "gh: HTTP 403" }));
  }
  const watched = watchedRows(host);
  substituteCodeHost(watched.host);
  const said: string[] = [];
  const write = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((chunk: string) => { said.push(String(chunk)); return true; }) as typeof process.stderr.write;
  try {
    writeHeartbeat(1_700_000_000_000, () => trackers);
  } finally {
    process.stderr.write = write;
  }
  const calls = watched.calls.filter(({ op }) => op === "writeHeartbeatVariable" || op === "editComment").map(({ op, request }) => `${op} ${request.repo}`);
  return { calls, said, audit: host.rowsWorld.tail.audit, standingBody: standing.comments[0]!.body };
}

export const HOME = { key: "", repo: "a11ign/a11ign" };

export const ORG = { key: "agent-org", repo: "a11ign/agent-org" };

export const variableOf = (repo: string) => `writeHeartbeatVariable ${repo}`;

export const commentOf = (repo: string) => `editComment ${repo}`;

export const DECLARATION = (units: object) => JSON.stringify({ tracker: [{ key: "", repo: "a11ign/a11ign" }], units });

export const HEALTH_NOW = NOW;

export const ledgerLine = (agoMs: number, subject: string, cause = TICK_OVERRAN) => `${HEALTH_NOW - agoMs}\tceo/${cause}/${subject}\tceo`;
