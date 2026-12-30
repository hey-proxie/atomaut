/** `chairman-priority` as a property of who added its label. */

import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../../../src/lib/present.ts";
import { githubTicketAdapter, HELPERS, issue, ROW, SCOPE } from "./adapter.test.support.ts";
import { labelOfFlag as flagLabel } from "./flags.ts";

const labelOfFlag = (flag: Parameters<typeof flagLabel>[0]) => flagLabel(flag, HELPERS.labels);

const readChairmanItem = (login: string, logins: string[]) => present(githubTicketAdapter({ scope: SCOPE, chairmanLogins: logins,
  run: () => JSON.stringify(issue({ labels: ["priority:chairman"], timeline: labeled(login) })) }).readItem(ROW), "the ticket item read for the chairman row");

const labeled = (login: string) => [{ __typename: "LabeledEvent", createdAt: "2026-10-09T11:00:00Z", actor: { login }, label: { name: "priority:chairman" } }];

test("#484 adapter: `chairman-priority` is a property of WHO added the label, decided in the adapter (ADR 0046 decision 2)", () => {
  assert.deepEqual(readChairmanItem("DanBeckDev", ["DanBeckDev"]).flags, ["chairman-priority"]);
  assert.deepEqual(readChairmanItem("a11ign-ai-leads", ["DanBeckDev"]).flags, [], "added by someone else: not the chairman's");
  assert.deepEqual(readChairmanItem("DanBeckDev", []).flags, [], "no configured chairman, no chairman rows");
  assert.equal(labelOfFlag("chairman-priority"), "priority:chairman", "and the write side spells it the same");
});
