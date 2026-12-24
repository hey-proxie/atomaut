// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- pure reads of parsed host files; nothing here starts a process or reaches `gh`
/**
 * HEY-101: THE SHAPE OF A TICKET-ONLY HOST FILE IS ONE RULE, read by `project-config.ts` and by the Settings page's readers.
 * A host file with `projects` but no `primary` is a row-mode file that lost its `primary`: it is no ticket-only host, and the Settings page refuses it as the tool does.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { hasTicketOnlyShape } from "./ticket-only-shape.ts";
import { hostLevelRefusal, isTicketOnly } from "../settings-view/settings-verdict.ts";

const ROW_MODE_NO_PRIMARY = { schema: 1, home: "/home/agent", projects: [{ id: "app", checkout: "/home/agent/projects/app" }], clones: {}, tickets: { port: 4899 } };
const hostText = (host: object): string => JSON.stringify(host);

test("hasTicketOnlyShape: a tickets block, no primary, and projects absent or empty", () => {
  assert.equal(hasTicketOnlyShape({ tickets: {}, clones: {} }), true);
  assert.equal(hasTicketOnlyShape({ tickets: {}, projects: [] }), true);
});

test("hasTicketOnlyShape: not with a primary, with projects, without tickets, or for anything but an object", () => {
  assert.equal(hasTicketOnlyShape({ primary: "p", projects: [], tickets: {} }), false);
  assert.equal(hasTicketOnlyShape({ projects: [{ id: "p" }], tickets: {} }), false);
  assert.equal(hasTicketOnlyShape({ projects: null, tickets: {} }), false);
  assert.equal(hasTicketOnlyShape({ clones: {} }), false);
  assert.equal(hasTicketOnlyShape(null), false);
  assert.equal(hasTicketOnlyShape([]), false);
});

test("the Settings page reads a host with projects and no primary as a row-mode host, and refuses it for the missing primary", async () => {
  assert.equal(isTicketOnly(ROW_MODE_NO_PRIMARY), false);
  const refusal = await hostLevelRefusal(hostText(ROW_MODE_NO_PRIMARY), "/home/agent/.agent-org/host.json", ROW_MODE_NO_PRIMARY);
  assert.match(refusal ?? "", /primary/);
});

test("the Settings page does not read a ticket-only host against a project it does not declare", async () => {
  const host = { clones: {}, tickets: { port: 4899 } };
  assert.equal(isTicketOnly(host), true);
  assert.equal(await hostLevelRefusal(hostText(host), "/home/agent/.agent-org/host.json", host), null);
});
