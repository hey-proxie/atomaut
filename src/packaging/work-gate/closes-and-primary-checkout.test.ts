/** Open pull requests that close an issue GitHub did not resolve, and the primary checkout's drift from origin. */
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { forgetActivation } from "../../plugins/active.ts";
import { readPrs } from "../../work-gate/reads/read-memo-and-exit.ts";
import { forgetRefusedReads } from "../../ticket-port/rows-by-label.ts";

afterEach(() => forgetActivation());

beforeEach(() => forgetRefusedReads());

test("#2823: readPrs asks for `closingIssuesReferences` and `createdAt`, the two fields the Closes cause reads", () => {
  const calls: string[][] = [];
  readPrs({ run: (commandArguments: string[]) => {
    calls.push(commandArguments);
    return "[]";
  } });
  const fields = new Set(String(calls[0][calls[0].indexOf("--json") + 1]).split(","));
  assert.ok(fields.has("closingIssuesReferences") && fields.has("createdAt"));
});
