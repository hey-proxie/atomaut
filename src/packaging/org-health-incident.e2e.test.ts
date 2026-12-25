// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the real gate runs with a stub `gh` first on PATH under a scratch HOME; nothing here reaches the real one
/**
 * The real gate run as a process during a GitHub incident (agent-org#1178). One gate run is some 40 programs, so the healthy run is `org-health.e2e.test.ts`.
 * It leaves out the flag-without-a-switch order, since that counts what the project under test has not set.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import "./fixtures/org-health/gate-project.ts";
import { gateAsAProcess } from "./fixtures/org-health/gate-as-a-process.ts";

const { SIGNALS } = await import("../org-health/thresholds.ts");

type Order = { session: string; cause: string; subject: string; causeKey: string };

const ordersOf = (ran: ReturnType<typeof gateAsAProcess>) => ran.stdout.split("\n").filter(Boolean).map((line) => JSON.parse(line) as Order);

test("THE GATE AS A PROCESS, agent-org#1178: a GitHub incident IS offered as its own order, and it is the only org-health order a refused merge read leaves", () => {
  const ran = gateAsAProcess("incident");
  assert.match(ran.stderr, /GITHUB INCIDENT: Incident with Actions, Pull Requests and Issues/, ran.stderr);
  const offered = ordersOf(ran).filter((o) => o.cause === "org-health" && o.subject !== SIGNALS.FLAG_WITHOUT_SWITCH);
  assert.deepEqual(offered.map((o) => o.subject), ["github-incident"], "the incident is offered, and the refusal still is not a stall");
  assert.equal(offered[0].causeKey, "ceo/org-health/github-incident/stubincident01");
});
