/** module: HEY-491 -- which open checks a person may close */
import assert from "node:assert/strict";

import { testEach } from "../../lib/test-each.ts";
import type { CheckRecord } from "./checks.ts";
import { personCloseRefusal } from "./person-close.ts";

const needs = { capability: "agents-host", why: "x" };

testEach("HEY-491: a person closes their own check and a parked agent check, and no other", [
  { name: "person", over: { runner: "person" }, refusal: null },
  { name: "session", over: { runner: "session" }, refusal: null },
  { name: "parked agent", over: { runner: "agent", needs }, refusal: null },
  { name: "agent", over: { runner: "agent" }, refusal: "A11-1#1 is an agent's check, which a verifier run closes" },
  { name: "routed agent", over: { runner: "agent", needs: { ...needs, routedTo: "mac" } }, refusal: "A11-1#1 is an agent's check, which a verifier run closes" },
  { name: "routed agent out of tries", over: { runner: "agent", needs: { ...needs, routedTo: "mac" }, verifier: { run: null, tries: 2 } }, refusal: null },
  { name: "routed agent on its last try", over: { runner: "agent", needs: { ...needs, routedTo: "mac" }, verifier: { run: "c2", tries: 2 } }, refusal: "A11-1#1 is an agent's check, which a verifier run closes" },
  { name: "routed agent with a try left", over: { runner: "agent", needs: { ...needs, routedTo: "mac" }, verifier: { run: null, tries: 1 } }, refusal: "A11-1#1 is an agent's check, which a verifier run closes" },
  { name: "agent out of tries that waits on no capability", over: { runner: "agent", verifier: { run: null, tries: 2 } }, refusal: "A11-1#1 is an agent's check, which a verifier run closes" },
  { name: "board", over: { runner: "board" }, refusal: "A11-1#1 is the board's check, which the board watches itself" },
  { name: "ticket", over: { runner: "ticket" }, refusal: "A11-1#1 waits for the follow-up ticket that does its work" },
] as const, ({ over, refusal }) => {
  const check: CheckRecord = { id: "A11-1#1", key: "A11-1", url: null, line: "l", owner: null, listedAt: 0, state: "open", ...over };
  assert.equal(personCloseRefusal(check), refusal);
});
