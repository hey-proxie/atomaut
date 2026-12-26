// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the reports are a file in a temporary directory; the one real process is `node` running `bin.ts ticket:page-reports`, which reads it
/** HEY-22: a run without the board key reads what the pages left open showed through the last update, `atomaut ticket:page-reports`, so A11-217's After-merge check can be verified. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { boardKeyPath } from "./remote-access/board-key.ts";
import { browserSessionsPath } from "./remote-access/browser-sessions.ts";
import { EMPTY_REPORTS, withReport } from "./page-reports/page-reports.ts";
import type { PageReport, PageReportsFile } from "./page-reports/page-reports.types.ts";
import { pageReportsPath } from "./page-reports/page-reports-file.ts";
import { answerOf, main, runCommand } from "./page-reports-command.ts";
import { asProgram, inProcess } from "../lib/stand-ins/in-process-command.test.support.ts";
import type { PackageManifest, PageReportsAnswer } from "./page-reports-command.types.ts";
import { compareCodeUnits } from "../lib/code-unit-order.ts";

const T0 = Date.UTC(2026, 9, 27, 0, 11, 20);

const report = (over: Partial<PageReport> = {}): PageReport => ({
  id: "r1", connection: "local", page: "Tickets", from: "v0.323.0", to: "v0.324.0", views: ["updating", "slow", "back"],
  updatingAt: T0, slowAt: T0 + 61_000, backAt: T0 + 80_000, ...over,
});

const filed = (...reports: PageReport[]): PageReportsFile => {
  let file = EMPTY_REPORTS;
  for (const next of reports) file = withReport(file, next);
  return file;
};

/** A host whose state directory holds `file` as its page reports (none when `file` is null), with no board key and no browser sessions. */
function board(file: PageReportsFile | string | null) {
  const directory = temporaryDirectory("page-reports-command-");
  const state = join(directory, "state");
  mkdirSync(join(state, "tickets"), { recursive: true });
  if (file !== null) writeFileSync(pageReportsPath(state), typeof file === "string" ? file : JSON.stringify(file));
  const host = join(directory, "host.json");
  writeFileSync(host, JSON.stringify({ clones: { atomaut: directory }, stateDir: state }));
  return { host, state, env: { ATOMAUT_TICKET_HOST: host } };
}

/** A release folder of the tool, named by its tag `tag`, which is the version this host runs. */
function release(tag: string): string {
  const folder = join(temporaryDirectory("page-reports-root-"), "versions", tag);
  mkdirSync(folder, { recursive: true });
  return folder;
}

const jsonOf = (argv: readonly string[], environment: NodeJS.ProcessEnv, root: string): PageReportsAnswer => JSON.parse(main(argv, environment, root).out) as PageReportsAnswer;

test("HEY-22: it prints each page of the update to the running version, the first to show Back first: its name, Updating, Slow and Back with their times, and the versions, and exits 0", () => {
  const { env } = board(filed(report(), report({ id: "r2", page: "Runs", connection: "work", views: ["updating", "back"], slowAt: null, updatingAt: T0 + 2_000, backAt: T0 + 30_000 })));
  assert.deepEqual(main([], env, release("v0.324.0")), { code: 0, out: [
    "Runs (connection work): Updating 2026-10-27T00:11:22Z, Back 2026-10-27T00:11:50Z, v0.323.0 -> v0.324.0",
    "Tickets (connection local): Updating 2026-10-27T00:11:20Z, Slow 2026-10-27T00:12:21Z, Back 2026-10-27T00:12:40Z, v0.323.0 -> v0.324.0",
  ].join("\n") });
});

test("HEY-22: a page whose Slow screen showed says so, and one that showed no Updating says Back only", () => {
  const { env } = board(filed(report(), report({ id: "b", page: "Lessons", views: ["back"], from: null, updatingAt: null, slowAt: null, backAt: T0 + 90_000 })));
  const lines = main([], env, release("v0.324.0")).out.split("\n");
  assert.match(lines[0], /^Tickets .*: Updating .*, Slow 2026-10-27T00:12:21Z, Back /);
  assert.equal(lines[1], "Lessons (connection local): Back only (Updating not shown), Back 2026-10-27T00:12:50Z, to v0.324.0");
});

test("HEY-22: --json prints the running version, the last update with its pages, and the updates the file holds", () => {
  const file = filed(report());
  const { env } = board(file);
  assert.deepEqual(jsonOf(["--json"], env, release("v0.324.0")), { running: "v0.324.0", last: file.updates[0], updates: file.updates });
});

test("HEY-22: with no page reported for the running version it says so and exits 1, though an earlier update was reported", () => {
  const { env } = board(filed(report()));
  const answer = main([], env, release("v0.325.0"));
  assert.equal(answer.code, 1);
  assert.equal(answer.refused, undefined, "an answer, not a failure");
  assert.equal(answer.out.split("\n", 1)[0], "no page reported the update to v0.325.0");
  assert.match(answer.out, /\nearlier updates:\nv0\.323\.0 -> v0\.324\.0: 1 page, last Back 2026-10-27T00:12:40Z$/);
  assert.deepEqual(jsonOf(["--json"], env, release("v0.325.0")).last, null);
});

test("HEY-22: with no file at all it says no page reported, and exits 1", () => {
  const answer = main([], board(null).env, release("v0.324.0"));
  assert.deepEqual(answer, { code: 1, out: "no page reported the update to v0.324.0" });
});

test("HEY-22: the last update is the newest to the running version, and the others are listed after it, the newest first", () => {
  const file = filed(report({ id: "a", from: "v0.321.0", to: "v0.322.0", updatingAt: T0 - 9_000_000, slowAt: null, views: ["updating", "back"], backAt: T0 - 8_000_000 }), report({ id: "b", from: "v0.322.0", to: "v0.323.0", slowAt: null, views: ["updating", "back"], updatingAt: T0 - 5_000_000, backAt: T0 - 4_000_000 }), report());
  const out = main([], board(file).env, release("v0.323.0")).out;
  assert.match(out, /^Tickets .*: Updating 2026-10-26T.*, v0\.322\.0 -> v0\.323\.0\nearlier updates:\nv0\.323\.0 -> v0\.324\.0: 1 page, .*\nv0\.321\.0 -> v0\.322\.0: 1 page, /);
});

test("HEY-22: from a checkout whose version cannot be read, the last update is the newest the file holds", () => {
  const file = filed(report({ id: "a", from: "v0.321.0", to: "v0.322.0" }), report());
  assert.deepEqual(answerOf(file.updates, null).last, file.updates[1]);
  assert.equal(answerOf([], null).last, null);
  const noVersion = main([], board(filed()).env, temporaryDirectory("no-version-"));
  assert.match(noVersion.out, /^no page reported the update to a newer version$/);
});

test("HEY-22: the read changes nothing: every file of the state directory keeps its bytes and its time, and none is added, and no key or session file is read or made", () => {
  const { env, state } = board(filed(report()));
  const before = snapshot(state);
  assert.equal(main([], env, release("v0.324.0")).code, 0);
  assert.equal(main(["--json"], env, release("v0.325.0")).code, 1);
  assert.deepEqual(snapshot(state), before);
  assert.deepEqual(listing(state).filter((name) => name === boardKeyPath(state) || name === browserSessionsPath(state)), [], "neither the key nor the browser sessions are there to be read");
});

test("HEY-22: a file that is damaged is said to be that and exits 1, and is never read as no page having reported", () => {
  const damaged = ["{ half", JSON.stringify({ updates: [{ from: "v0.1.0", to: "v0.2.0", pages: [{ page: "Tickets" }] }] })];
  const answers = damaged.map((text) => main([], board(text).env, release("v0.324.0")));
  for (const answer of answers) {
    assert.deepEqual([answer.code, answer.refused], [1, true]);
    assert.match(answer.out, /^ticket:page-reports: .*page-reports\.json/);
  }
  const unknown = main([], { ATOMAUT_TICKET_HOST: "/nonexistent/host.json" }, release("v0.324.0"));
  assert.deepEqual([unknown.code, unknown.refused], [1, true]);
});

test("HEY-22: an argument other than --json is refused with the usage, exit 2", () => {
  const { env } = board(filed(report()));
  for (const argv of [["HEY-1"], ["--jsn"], ["--json", "now"]]) assert.deepEqual(main(argv, env, release("v0.324.0")), { code: 2, out: "usage: atomaut ticket:page-reports [--json]", refused: true });
});

/** Every file and folder under `directory`, as a path from it. */
const listing = (directory: string): string[] => readdirSync(directory, { recursive: true, encoding: "utf8" }).toSorted(compareCodeUnits);

/** Every file under `directory`, with its bytes and its modification time. */
const snapshot = (directory: string): string[] => listing(directory).flatMap((name) => {
  const stat = statSync(join(directory, name));
  return [stat.isFile() ? `${name} ${stat.mtimeMs} ${readFileSync(join(directory, name), "utf8")}` : name];
});


const PAGE_REPORTS = new URL("../commands/ticket-mode/page-reports-cli.ts", import.meta.url);

test("HEY-22: a real `atomaut ticket:page-reports`, with the host's file and no key or code in its environment, prints the update and exits 0", async () => {
  const version = `v${(JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as PackageManifest).version}`;
  const { env, state } = board(filed(report({ to: version })));
  const ran = await inProcess(asProgram(PAGE_REPORTS, [], runCommand), env);
  assert.deepEqual([ran.status, ran.stderr], [0, ""]);
  assert.match(ran.stdout, new RegExp(String.raw`^Tickets \(connection local\): Updating 2026-10-27T00:11:20Z, Slow 2026-10-27T00:12:21Z, Back 2026-10-27T00:12:40Z, v0\.323\.0 -> ${RegExp.escape(version)}\n$`));
  assert.equal(listing(state).includes("tickets/board-key"), false);
  const refused = await inProcess(asProgram(PAGE_REPORTS, ["--jsn"], runCommand), env);
  assert.deepEqual([refused.status, refused.stdout], [2, ""]);
  assert.match(refused.stderr, /unknown flag --jsn/);
});
