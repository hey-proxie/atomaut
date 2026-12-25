// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- each program runs as a child process of its own on a temporary host file and a temporary HOME; nothing here reaches `gh`, `herdr`, `systemctl` or a tracker
/**
 * HEY-150: ON A TICKET-ONLY HOST, `host:check` IN EVERY MODE SAYS SO AND STOPS.
 *
 * HEY-101 made a host file with `tickets` and no `primary` valid for every command, so `host:check` loaded and then died on the blank project (`HostConfigRefusal: ... projects it is missing`),
 * and the interactive install had nothing to stop it writing. Each test runs the real program with `ATOMAUT_TICKET` out of its environment and `HOME` in a temporary directory.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { withoutKeys } from "../../lib/without-keys.ts";
import { ticketOnlyHostLine } from "../../host-units/ticket-only-host-line.ts";
import type { HostCheckReport, NewDirectory } from "./ticket-only-host-host-check.types.ts";

const HOST_UNITS = fileURLToPath(new URL("../../host-units.ts", import.meta.url));
const WHY = "this is a ticket-only host";
const TICKET_ONLY = { schema: 1, clones: {}, tickets: { port: 4899 } };
const ROW_MODE_NO_PRIMARY = { schema: 1, home: "/home/agent", projects: [{ id: "app", checkout: "/home/agent/projects/app" }], clones: {}, tickets: { port: 4899 } };

const scratch = mkdtempSync(join(tmpdir(), "ticket-only-host-check-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

/** A factory of new empty folders under `root`, each with a name no earlier one of them had. */
function freshDirectories(root: string): NewDirectory {
  let written = 0;
  return () => {
    const directory = join(root, `d-${written++}`);
    mkdirSync(directory);
    return directory;
  };
}

const freshDirectory = freshDirectories(scratch);

/**
 * One run of `args` on a ticket-only host: it exits 0, its stdout starts with `line`, and nothing is written under HOME. A `stderrMustNotMatch` is a pattern its stderr must not hold.
 * @param arguments_ the arguments of the run
 * @param line what its stdout starts with
 * @param stderrMustNotMatch a pattern its stderr must not hold
 */
function assertSaysAndTouchesNothing(arguments_: string[], line: string, stderrMustNotMatch?: RegExp): void {
  const run = hostCheck(TICKET_ONLY, arguments_);
  assert.equal(run.status, 0, `${arguments_.join(" ")}: ${run.stderr}`);
  assert.ok(run.stdout.startsWith(line), run.stdout);
  if (stderrMustNotMatch) assert.doesNotMatch(run.stderr, stderrMustNotMatch);
  assert.ok(isEmpty(run.home), `${arguments_.join(" ")} wrote under HOME: ${readdirSync(run.home, { recursive: true }).join(", ")}`);
}

/**
 * `host-units.ts` with `arguments_` on `host`, in a new empty `HOME`, which the result names.
 * @param host the host file's content
 * @param arguments_ the arguments of the run
 */
function hostCheck(host: object, arguments_: string[]) {
  const hostPath = join(freshDirectory(), "host.json");
  writeFileSync(hostPath, JSON.stringify(host));
  const home = freshDirectory();
  const run = spawnSync(process.execPath, [HOST_UNITS, ...arguments_], {
    encoding: "utf8", env: { ...withoutKeys(process.env, "ATOMAUT_TICKET"), ATOMAUT_HOST: hostPath, HOME: home }, stdio: ["ignore", "pipe", "pipe"], timeout: 60_000,
  });
  return { status: run.status, stdout: run.stdout, stderr: run.stderr, home };
}

const isEmpty = (directory: string): boolean => readdirSync(directory, { recursive: true }).length === 0;

test("HEY-150: host:check, --fix and --fix --dry-run on a ticket-only host say nothing was checked, exit 0, and never read the declaration", () => {
  for (const arguments_ of [[], ["--fix"], ["--fix", "--dry-run"]]) assertSaysAndTouchesNothing(arguments_, `host check: nothing checked, ${WHY}`, /HostConfigRefusal|projects|REFUSED/);
});

test("HEY-150: the interactive install on a ticket-only host installs nothing and writes nothing under HOME", () => {
  for (const arguments_ of [["--install"], ["--install", "--allow-no-apps"], ["--install", "--unattended"]]) assertSaysAndTouchesNothing(arguments_, `host install: nothing installed, ${WHY}`);
});

test("HEY-150: --json on a ticket-only host is a report that was not asked, with the reason, no findings and no notes", () => {
  const run = hostCheck(TICKET_ONLY, ["--json"]);
  assert.equal(run.status, 0, run.stderr);
  const report = JSON.parse(run.stdout) as HostCheckReport;
  assert.equal(report.asked, false);
  assert.ok(report.why.startsWith(WHY), report.why);
  assert.deepEqual([report.findings, report.notes], [[], []]);
  assert.ok(isEmpty(run.home));
});

test("HEY-150: --json wins over --install and --unattended on a ticket-only host, as on any host: a report, exit 0", () => {
  for (const arguments_ of [["--json", "--install"], ["--json", "--unattended"]]) assertJsonReportNotAsked(arguments_);
});

/**
 * A run of `arguments_` on a ticket-only host exits 0 and prints a report whose `asked` is false.
 * @param arguments_ the arguments of the run
 */
function assertJsonReportNotAsked(arguments_: string[]): void {
  const run = hostCheck(TICKET_ONLY, arguments_);
  assert.equal(run.status, 0, `${arguments_.join(" ")}: ${run.stderr}`);
  assert.equal((JSON.parse(run.stdout) as Pick<HostCheckReport, "asked">).asked, false);
}

test("HEY-150: --unattended without --install is refused on a ticket-only host too", () => {
  const run = hostCheck(TICKET_ONLY, ["--unattended"]);
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /--unattended is a mode of the install/);
});

test("HEY-150: a row-mode host with no primary still refuses for the primary in host:check", () => {
  const run = hostCheck(ROW_MODE_NO_PRIMARY, []);
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /field `primary` REFUSED: it is missing/);
  assert.doesNotMatch(run.stdout, /ticket-only/);
});

test("HEY-150: ticketOnlyHostLine picks the line of the mode: the install's, --json's report, or the check's", () => {
  assert.equal(ticketOnlyHostLine(["--install"], WHY), `host install: nothing installed, ${WHY}\n`);
  assert.equal(ticketOnlyHostLine(["--install", "--unattended"], WHY), `host install: nothing installed, ${WHY}\n`);
  assert.deepEqual(JSON.parse(ticketOnlyHostLine(["--json"], WHY)), { asked: false, why: WHY, findings: [], notes: [] });
  assert.deepEqual(JSON.parse(ticketOnlyHostLine(["--json", "--install"], WHY)), { asked: false, why: WHY, findings: [], notes: [] });
  for (const arguments_ of [[], ["--fix"], ["--fix", "--dry-run"]]) assert.equal(ticketOnlyHostLine(arguments_, WHY), `host check: nothing checked, ${WHY}\n`);
});
