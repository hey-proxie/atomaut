// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the real gate runs with a stub `gh` first on PATH under a scratch HOME; nothing here reaches the real one
/**
 * The real gate run as a process on a healthy GitHub: it asks the org-health question and reports a refused merge read. One gate run is some 40 programs, so the incident run is `org-health-incident.e2e.test.ts`.
 * It leaves out the flag-without-a-switch order, since that counts what the project under test has not set.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import "./fixtures/org-health/gate-project.ts";
import { gateAsAProcess } from "./fixtures/org-health/gate-as-a-process.ts";

const { SIGNALS } = await import("../org-health/thresholds.ts");

type Order = { session: string; cause: string; subject: string; causeKey: string };

const ordersOf = (ran: ReturnType<typeof gateAsAProcess>) => ran.stdout.split("\n").filter(Boolean).map((line) => JSON.parse(line) as Order);

test("THE GATE AS A PROCESS runs the question: a refused merge read is said on stderr as an UNKNOWN, and is not offered as a stall", () => {
  const ran = gateAsAProcess("operational");
  assert.match(ran.stderr, /org-health: no-merge-while-work-exists UNKNOWN -- the last merge could not be read/, ran.stderr);
  assert.match(ran.stderr, /github-status: operational/, "POSITIVE CONTROL: the stub reached the gate's status call, so the live page was not what was read\n" + ran.stderr);
  assert.deepEqual(ordersOf(ran).filter((o) => o.cause === "org-health" && o.subject !== SIGNALS.FLAG_WITHOUT_SWITCH), [], "a refusal is not evidence of a stall");
  assert.deepEqual(SIGNALS.NO_MERGE, "no-merge-while-work-exists");
});
