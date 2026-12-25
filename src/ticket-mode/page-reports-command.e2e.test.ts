// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the reports are a file in a temporary directory; the one real process is `node` running `bin.ts ticket:page-reports`, which reads it
/** HEY-22: a run without the board key reads what the pages left open showed through the last update, `atomaut ticket:page-reports`, so A11-217's After-merge check can be verified. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpDir } from "../lib/tmp-fixture.ts";
import { EMPTY_REPORTS, withReport, type PageReport, type PageReportsFile } from "./page-reports/page-reports.ts";
import { pageReportsPath } from "./page-reports/page-reports-file.ts";

const BIN = fileURLToPath(new URL("../bin.ts", import.meta.url));
const T0 = Date.UTC(2026, 9, 27, 0, 11, 20);

const report = (over: Partial<PageReport> = {}): PageReport => ({
  id: "r1", connection: "local", page: "Tickets", from: "v0.323.0", to: "v0.324.0", views: ["updating", "slow", "back"],
  updatingAt: T0, slowAt: T0 + 61_000, backAt: T0 + 80_000, ...over,
});

const filed = (...reports: PageReport[]): PageReportsFile => reports.reduce(withReport, EMPTY_REPORTS);

/** A host whose state directory holds `file` as its page reports (none when `file` is null), with no board key and no browser sessions. */
function board(file: PageReportsFile | string | null) {
  const dir = tmpDir("page-reports-command-");
  const state = join(dir, "state");
  mkdirSync(join(state, "tickets"), { recursive: true });
  if (file !== null) writeFileSync(pageReportsPath(state), typeof file === "string" ? file : JSON.stringify(file));
  const host = join(dir, "host.json");
  writeFileSync(host, JSON.stringify({ clones: { atomaut: dir }, stateDir: state }));
  return { host, state, env: { ATOMAUT_TICKET_HOST: host } };
}

test("HEY-22: a real `atomaut ticket:page-reports`, with the host's file and no key or code in its environment, prints the update and exits 0", () => {
  const version = `v${(JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version: string }).version}`;
  const { env, state } = board(filed(report({ to: version })));
  const ran = spawnSync(process.execPath, [BIN, "ticket:page-reports"], { encoding: "utf8", env: { ...process.env, ...env } });
  assert.deepEqual([ran.status, ran.stderr], [0, ""]);
  assert.match(ran.stdout, new RegExp(`^Tickets \\(connection local\\): Updating 2026-10-27T00:11:20Z, Slow 2026-10-27T00:12:21Z, Back 2026-10-27T00:12:40Z, v0\\.323\\.0 -> ${version.replaceAll(".", "\\.")}\\n$`));
  assert.equal(listing(state).includes("tickets/board-key"), false);
  const refused = spawnSync(process.execPath, [BIN, "ticket:page-reports", "--jsn"], { encoding: "utf8", env: { ...process.env, ...env } });
  assert.deepEqual([refused.status, refused.stdout], [2, ""]);
  assert.match(refused.stderr, /unknown flag --jsn/);
});

/** Every file and folder under `dir`, as a path from it. */
const listing = (dir: string): string[] => readdirSync(dir, { recursive: true, encoding: "utf8" }).sort();
