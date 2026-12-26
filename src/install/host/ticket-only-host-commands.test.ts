// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- each program runs as a child process of its own on a temporary host file and a temporary HOME; nothing here reaches `gh`, `herdr`, `systemctl` or a tracker
/**
 * HEY-101: A TICKET-ONLY HOST IS VALID FOR EVERY COMMAND, NOT ONLY FOR A TICKET RUN.
 *
 * A host file with a `tickets` block, no `primary` and no projects used to be valid only while `ATOMAUT_TICKET` was set, so `update`'s host install step
 * (`host:install --unattended`) and `messaging:listen` died at import with `field primary REFUSED: it is missing`. Each test runs the real program (but for `start listener`, which HEY-373 runs in this process, on a stated platform) with
 * `ATOMAUT_TICKET` out of its environment and `HOME` in a temporary directory:
 *
 *  1. update's host install step passes on a ticket-only host, and says it installed nothing.
 *  2. `messaging:listen` never shows the `primary` refusal (HEY-374: with no `tickets.messaging` it says OFF, says where messaging is set, and exits 0), and neither do `start` and `status`.
 *  3. A row-mode host file with no `primary` refuses as before, in the host install step and in `messaging:listen`.
 *  4. `isTicketOnlyHost` is a test of the file's shape alone.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { isTicketOnlyHost } from "../../project/project-config.ts";
import { scratch, hostFile, withEnvironment } from "./ticket-only-host-commands.test.support.ts";

test("isTicketOnlyHost: the host file's shape alone, with no ATOMAUT_TICKET in sight", () => {
  withEnvironment({ ATOMAUT_TICKET: undefined }, () => {
    assert.equal(isTicketOnlyHost(hostFile({ tickets: {}, clones: {} })), true);
    assert.equal(isTicketOnlyHost(hostFile({ tickets: {}, projects: [] })), true);
    assert.equal(isTicketOnlyHost(hostFile({ primary: "p", projects: [], tickets: {} })), false);
    assert.equal(isTicketOnlyHost(hostFile({ projects: [{ id: "p" }], tickets: {} })), false);
    assert.equal(isTicketOnlyHost(hostFile({ clones: {} })), false);
    assert.equal(isTicketOnlyHost(join(scratch, "missing.json")), false);
  });
});
