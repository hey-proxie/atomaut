// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- each program runs as a child process of its own on a temporary host file and a temporary HOME; nothing here reaches `gh`, `herdr`, `systemctl` or a tracker
/**
 * HEY-150: ON A TICKET-ONLY HOST, `host:check` IN EVERY MODE SAYS SO AND STOPS.
 *
 * HEY-101 made a host file with `tickets` and no `primary` valid for every command, so `host:check` loaded and then died on the blank project (`HostConfigRefusal: ... projects it is missing`),
 * and the interactive install had nothing to stop it writing. Each test runs the real program with `ATOMAUT_TICKET` out of its environment and `HOME` in a temporary directory.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { ticketOnlyHostLine } from "../../host-units/ticket-only-host-line.ts";
import { asProgram, crashingAsNode, inProcess } from "../../lib/stand-ins/in-process-command.test.support.ts";
import { TICKET_ONLY, WHY, assertSaysAndTouchesNothing, freshDirectory, hostFile, isEmpty } from "./ticket-only-host-host-check.test.support.ts";
import type { Run } from "./ticket-only-host-host-check.test.support.types.ts";
import type { HostCheckReport } from "./ticket-only-host-host-check.types.ts";

/** The host is read as the command loads, so it is set before the load: this file's process is a ticket-only host, in an empty HOME. */
const LOAD_HOME = freshDirectory();
Object.assign(process.env, { ATOMAUT_HOST: hostFile(TICKET_ONLY), HOME: LOAD_HOME });
delete process.env.ATOMAUT_TICKET;
const { main } = await import("../../host-units/host-check-run.ts");
const ENTRY = new URL("../../commands/host-units-cli.ts", import.meta.url);

test("HEY-150: ticketOnlyHostLine picks the line of the mode: the install's, --json's report, or the check's", () => {
  assert.equal(ticketOnlyHostLine(["--install"], WHY), `host install: nothing installed, ${WHY}\n`);
  assert.equal(ticketOnlyHostLine(["--install", "--unattended"], WHY), `host install: nothing installed, ${WHY}\n`);
  assert.deepEqual(JSON.parse(ticketOnlyHostLine(["--json"], WHY)), { asked: false, why: WHY, findings: [], notes: [] });
  assert.deepEqual(JSON.parse(ticketOnlyHostLine(["--json", "--install"], WHY)), { asked: false, why: WHY, findings: [], notes: [] });
  for (const arguments_ of [[], ["--fix"], ["--fix", "--dry-run"]]) assert.equal(ticketOnlyHostLine(arguments_, WHY), `host check: nothing checked, ${WHY}\n`);
});

test("HEY-150: host:check, --fix and --fix --dry-run on a ticket-only host say nothing was checked, exit 0, and never read the declaration", async () => {
  for (const arguments_ of [[], ["--fix"], ["--fix", "--dry-run"]]) assertSaysAndTouchesNothing(await hostCheckHere(arguments_), `host check: nothing checked, ${WHY}`, /HostConfigRefusal|projects|REFUSED/);
});

test("HEY-150: the interactive install on a ticket-only host installs nothing and writes nothing under HOME", async () => {
  for (const arguments_ of [["--install"], ["--install", "--allow-no-apps"], ["--install", "--unattended"]]) assertSaysAndTouchesNothing(await hostCheckHere(arguments_), `host install: nothing installed, ${WHY}`);
});

test("HEY-150: --json on a ticket-only host is a report that was not asked, with the reason, no findings and no notes", async () => {
  const run = await hostCheckHere(["--json"]);
  assert.equal(run.status, 0, run.stderr);
  const report = JSON.parse(run.stdout) as HostCheckReport;
  assert.equal(report.asked, false);
  assert.ok(report.why.startsWith(WHY), report.why);
  assert.deepEqual([report.findings, report.notes], [[], []]);
  assert.ok(isEmpty(run.home));
});

test("HEY-150: --json wins over --install and --unattended on a ticket-only host, as on any host: a report, exit 0", async () => {
  for (const arguments_ of [["--json", "--install"], ["--json", "--unattended"]]) await assertJsonReportNotAsked(arguments_);
});

/**
 * A run of `arguments_` on a ticket-only host exits 0 and prints a report whose `asked` is false.
 * @param arguments_ the arguments of the run
 */
async function assertJsonReportNotAsked(arguments_: string[]): Promise<void> {
  const run = await hostCheckHere(arguments_);
  assert.equal(run.status, 0, `${arguments_.join(" ")}: ${run.stderr}`);
  assert.equal((JSON.parse(run.stdout) as Pick<HostCheckReport, "asked">).asked, false);
}

/** The host check with `arguments_`, in this process, in a new empty `HOME`, which the result names. */
async function hostCheckHere(arguments_: string[]): Promise<Run> {
  const home = freshDirectory();
  const run = await inProcess(crashingAsNode(asProgram(ENTRY, arguments_, () => main(ENTRY.href))), { HOME: home });
  assert.ok(isEmpty(LOAD_HOME), "nothing was written under the HOME the command loaded in");
  return { ...run, home };
}

test("HEY-150: --unattended without --install is refused on a ticket-only host too", async () => {
  const run = await hostCheckHere(["--unattended"]);
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /--unattended is a mode of the install/);
});
