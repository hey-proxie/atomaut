// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every program the gate starts, `gh` and `herdr` included, is answered in this process; nothing reaches the real one
/**
 * #2401 and #2163 THE WIRING: a test that injects the detector's seam cannot see a deleted call in the gate's `main`, so the gate's own entry is run here, in this process,
 * over a HOME whose credential and registry say the instance is failing, and a disk with no free inodes. What the detector decides is in `reviewer-auth-detector.test.ts`.
 *
 * The gate is loaded by node's own loader (`webpackIgnore` leaves the `import` to it), as the setup files load theirs: the test bundle copies a built-in's functions when it first loads one, so a bundled gate would not see a stand-in put there later.
 * `main` runs when the module is the program, so `process.argv` names it and it is loaded once. Every program it asks is answered by `hostSays`: the stand-in `gh`,
 * `herdr` and `journalctl` answer, everything else fails as on a host that has nothing. The status page's child `node` is stood in for too. Nothing is started.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { hostFileWithoutStateDirectory } from "../lib/stand-ins/undeclared-host-fixture.ts";
import { asProgram, inProcess } from "../lib/stand-ins/in-process-command.test.support.ts";
import { answeringPrograms, childProcessNow } from "../lib/stand-ins/stand-in-programs.test.support.ts";
import { temporaryDirectoryForFile } from "../lib/temporary-fixture.ts";
import { STUB_JOURNAL, fullDiskIn } from "../host/disk-headroom.test.support.ts";
import type { Asked, Said } from "../lib/stand-ins/stand-in-programs.test.support.types.ts";
import type { GateRun, GateRunCache } from "./reviewer-auth-detector.types.ts";

const T0 = Date.UTC(2026, 8, 24, 12, 0, 0);
const MIN = 60_000;
const GATE_ENTRY = new URL("../work-gate.ts", import.meta.url);
/** Node's own `require`, which the test bundle does not rewrite: the full-disk preload has to patch the `node:fs` the gate is given. */
const nativeRequire = process.getBuiltinModule("node:module").createRequire(import.meta.url);

const DRAFT = { number: 9001, isDraft: true, headRefOid: "abc12345deadbeefcafe000011112222",
  statusCheckRollup: [{ name: "ci", status: "COMPLETED", conclusion: "SUCCESS" }],
  author: { login: "worker-judge" }, comments: [], labels: [], files: [], reviews: [] };

/** What the stand-in `herdr` says: the draft's reviewer has a workspace with one pane, and the pane shows it signed out. */
const HERDR_ANSWERS: ReadonlyArray<readonly [string, string]> = [
  ["workspace list", JSON.stringify({ result: { workspaces: [{ label: "reviewer-9001", workspace_id: "wR" }] } })],
  ["pane list", JSON.stringify({ result: { panes: [{ pane_id: "wR:p1" }] } })],
  ["pane read", "Your access token could not be refreshed. Please log out and sign in again."],
];

/**
 * The host the gate runs on: a `gh` that lists one draft, a `herdr` whose calls are recorded, a `journalctl` with one repeating line, and nothing else.
 * @param herdrAsked where each `herdr` call is recorded
 */
const hostSays = (herdrAsked: string[]) => ({ file, args }: Asked): Said => {
  const asked = args.join(" ");
  if (file === "gh") return { stdout: asked.startsWith("pr list") ? JSON.stringify([DRAFT]) : "[]" };
  if (file === "journalctl") return { stdout: STUB_JOURNAL };
  if (file !== "herdr") return { status: 1 };
  herdrAsked.push(asked);
  return { stdout: HERDR_ANSWERS.find(([words]) => asked.includes(words))?.[1] ?? "" };
};

/** The cache of the one gate run the tests share. */
const gateCache: GateRunCache = {};

/** ONE RUN OF THE GATE for both tests below: `main` ends the run with `process.exit`, and a module is the program only when it is first imported. */
const gateRun = (): Promise<GateRun> => (gateCache.run ??= gateInFreshHome());

async function gateInFreshHome(): Promise<GateRun> {
  const home = temporaryDirectoryForFile("reviewer-gate-");
  stateIn(home);
  nativeRequire(fullDiskIn(home));
  standInStatusWorker();
  const herdrAsked: string[] = [];
  const environment = { HOME: home, ATOMAUT_HOST: hostFileWithoutStateDirectory() };
  const main = asProgram(GATE_ENTRY, [], () => import(/* webpackIgnore: true */ GATE_ENTRY.href));
  const ran = await answeringPrograms(hostSays(herdrAsked), () => inProcess(main, environment));
  const orders = ran.stdout.split("\n").filter(Boolean).map((line) => JSON.parse(line));
  const ledger = readFileSync(join(home, ".cache/atomaut/reviewer-refreshes"), "utf8");
  return { ran, orders, ledger, herdrAsked: herdrAsked.join("\n") };
}

/** Answers the status page's child `node`, which is started and not waited for, by writing the file it would write: every component operational. */
function standInStatusWorker(): void {
  const body = JSON.stringify({ components: [{ name: "Actions", status: "operational" }] });
  childProcessNow.spawn = ((_node: string, words: string[]) => {
    const [file, token] = words.slice(-2) as [string, string];
    writeFileSync(file, JSON.stringify({ token, status: 200, body }));
    return { on: () => {}, unref: () => {} };
  }) as unknown as typeof childProcessNow.spawn;
  syncBuiltinESMExports();
}

function stateIn(home: string): void {
  mkdirSync(join(home, ".cache/atomaut"), { recursive: true });
  mkdirSync(join(home, ".codex"), { recursive: true });
  writeFileSync(join(home, ".cache/atomaut/reviewer-instances.json"), JSON.stringify({ "reviewer-9001": { spawnedAt: T0 } }));
  writeFileSync(join(home, ".codex/auth.json"), JSON.stringify({ last_refresh: new Date(T0 + MIN).toISOString() }));
}

test("#2401 THE GATE: `main` emits the incident to `ceo` beside the reviewer's own order, and records the refresh", async () => {
  const { ran, orders, ledger } = await gateRun();
  assert.ok(orders.some((o) => o.session === "reviewer-9001" && o.cause === "draft-awaiting-verdict"),
    `the reviewer's own order is addressed to reviewer-<n>; got ${ran.stdout} ${ran.stderr}`);
  const incident = orders.find((o) => o.cause === "reviewer-auth-failed");
  assert.ok(incident, `the detector ran inside the gate; got ${ran.stdout} ${ran.stderr}`);
  assert.equal(incident.session, "ceo");
  assert.match(incident.prompt, /reviewer-9001 {2}\(pane \+ refresh-silence\)/);
  assert.match(ledger, /"type":"refresh".*"live":1/);
});

test("#2163: the real gate emits the disk order FIRST of several, and writes DISK LOW on stderr", async () => {
  const { ran, orders, herdrAsked } = await gateRun();
  assert.ok(orders.length > 1, `the disk order must be first of SEVERAL for 'first' to mean anything; got ${JSON.stringify(orders.map((o) => o.cause))}\n${ran.stderr}`);
  assert.equal(orders[0].cause, "disk-headroom-low");
  assert.match(ran.stderr, /DISK LOW: \/ \+ \/tmp {2}FREE INODES: 0 of 1,000 \(0\.0%\)/);
  assert.match(herdrAsked, /workspace list/, "the gate asked the stand-in `herdr`, not the machine's");
});
