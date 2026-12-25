// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the log is a file in a temporary directory
/**
 * HEY-161: the log of agent requests counts the UTC day's lines, and survives a request being dismissed
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { appendFileSync } from "node:fs";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { agentRequestsPath, agentRequestsToday, logAgentRequest } from "./agent-requests.ts";

const NOON = Date.UTC(2026, 11, 17, 12);
const MIDNIGHT = Date.UTC(2026, 11, 17);

test("HEY-161: no log counts none, and each logged request counts once on its own UTC day", () => {
  const directory = temporaryDirectory("agent-requests-");
  assert.equal(agentRequestsToday(directory, NOON), 0);
  logAgentRequest(directory, "w1", MIDNIGHT - 1);
  logAgentRequest(directory, "w2", MIDNIGHT);
  logAgentRequest(directory, "w3", NOON);
  assert.equal(agentRequestsToday(directory, NOON), 2, "w1 is yesterday's, by a millisecond");
  assert.equal(agentRequestsToday(directory, MIDNIGHT - 1), 1);
});

test("HEY-161: a line that cannot be read counts as today's, so a damaged log never lets the cap fail open", () => {
  const directory = temporaryDirectory("agent-requests-");
  logAgentRequest(directory, "w1", NOON);
  appendFileSync(agentRequestsPath(directory), "{ not json\n{\"id\":\"w9\"}\n\n");
  logAgentRequest(directory, "w2", NOON);
  assert.equal(agentRequestsToday(directory, NOON), 4, "two lines of the log, two that cannot be read, and the blank line is no request");
});
