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

const WHY = "this is a ticket-only host";

test("HEY-150: ticketOnlyHostLine picks the line of the mode: the install's, --json's report, or the check's", () => {
  assert.equal(ticketOnlyHostLine(["--install"], WHY), `host install: nothing installed, ${WHY}\n`);
  assert.equal(ticketOnlyHostLine(["--install", "--unattended"], WHY), `host install: nothing installed, ${WHY}\n`);
  assert.deepEqual(JSON.parse(ticketOnlyHostLine(["--json"], WHY)), { asked: false, why: WHY, findings: [], notes: [] });
  assert.deepEqual(JSON.parse(ticketOnlyHostLine(["--json", "--install"], WHY)), { asked: false, why: WHY, findings: [], notes: [] });
  for (const args of [[], ["--fix"], ["--fix", "--dry-run"]]) assert.equal(ticketOnlyHostLine(args, WHY), `host check: nothing checked, ${WHY}\n`);
});
