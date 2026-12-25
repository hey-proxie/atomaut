// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the alert's reading over the stand-in git (`checkout-git.e2e.test.ts` holds it to git) and real records in temporary folders; no network and no `gh`
/** HEY-247: a project checkout more than an hour behind origin, whose command failed, or that could not be fetched for an hour, is told on the board, and the alert clears when the checkout has moved. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { Git } from "../worktree-ready/index.types.ts";
import { memoryCheckoutGit } from "./checkout-git-memory.test.support.ts";
import type { MemoryCheckout } from "./checkout-git-memory.types.ts";
import { projectCheckoutAlerts } from "./reading.ts";
import type { BehindCheckout, LackingCheckout } from "./reading.types.ts";
import { writeRecord } from "./record.ts";

const MIN = 60_000;
const COMMAND = "agent-org primary:update";

/**
 * The alerts of the one project `checkout`, read at `now`.
 * @param checkout the project's checkout
 * @param now the time it is read at
 * @param beforeTick the command the project declares
 */
async function alertsAt(checkout: string, now: number, beforeTick: string | null = COMMAND): Promise<readonly string[]> {
  const alerts = await projectCheckoutAlerts({ hostPath: "/unused", git, now: () => now, projects: () => [{ id: "a11ign", checkout, beforeTick }] });
  return alerts.map(({ sentence }) => sentence);
}

/** The checkouts a test made, which the stand-in git answers for. */
const checkouts: Record<string, MemoryCheckout> = {};
const git: Git = memoryCheckoutGit(checkouts);
const AT = 1_700_000_000;
/**
 * A git whose `log` fails part way, and which answers the other calls as {@link git} does.
 * @param folder the folder git runs in
 * @param commandArguments the arguments to git
 */
const failingGit: Git = async (folder, commandArguments) => (commandArguments[0] === "log" ? Promise.reject(new Error("fatal: bad object HEAD")) : git(folder, commandArguments));

/** A checkout one commit behind origin, fetched, and when that commit was made. */
function behindByOne(): BehindCheckout {
  return { ...checkoutLacking(AT), at: AT * 1000 };
}

/** A detached checkout that lacks commits made at `times` (s), oldest first, and its state, which a test may change. */
function checkoutLacking(...times: number[]): LackingCheckout {
  const checkout = temporaryDirectory("project-checkout-reading-");
  const state: MemoryCheckout = { lacks: times, branch: null, fetched: true };
  checkouts[checkout] = state;
  return { checkout, state };
}

test("61 minutes behind raises the alert, 59 does not, and it clears once the checkout has moved", async () => {
  const { checkout, state, at } = behindByOne();
  assert.deepEqual(await alertsAt(checkout, at + 59 * MIN), []);
  const [alert] = await alertsAt(checkout, at + 61 * MIN);
  assert.equal(alert, `The project checkout ${checkout} (a11ign) is 1 commit behind origin/main, the oldest from 1 h ago, so the board may be reading an old declaration.`);
  state.lacks = [];
  assert.deepEqual(await alertsAt(checkout, at + 61 * MIN), []);
});

test("26 hours behind says 26 h and how many commits", async () => {
  const { checkout } = checkoutLacking(AT, AT + 1);
  const at = AT * 1000;
  const [alert] = await alertsAt(checkout, at + 26 * 60 * MIN);
  assert.match(alert, /is 2 commits behind origin\/main, the oldest from 26 h ago/);
});

test("a failed run raises it at once, with the command and its reason", async () => {
  const { checkout } = checkoutLacking();
  await writeRecord(checkout, { ref: "origin/main", fetchedAt: 1_000, fetchError: null, run: { at: 1_000, ok: false, command: COMMAND, line: "exited 1: error: could not resolve host" } });
  assert.deepEqual(await alertsAt(checkout, 1_000 + MIN), [`The project checkout ${checkout} (a11ign) was not moved by its beforeTick \`${COMMAND}\`: exited 1: error: could not resolve host. The board tries again every ten minutes, and until it works it may be reading an old declaration.`]);
});

test("a last successful fetch more than an hour old raises it, and a fetch within the hour does not", async () => {
  const { checkout } = checkoutLacking();
  await writeRecord(checkout, { ref: "origin/main", fetchedAt: 10_000, fetchError: "could not resolve host", run: null });
  assert.deepEqual(await alertsAt(checkout, 10_000 + 59 * MIN), []);
  assert.deepEqual(await alertsAt(checkout, 10_000 + 61 * MIN), [`The project checkout ${checkout} (a11ign) could not be checked against origin: it was last fetched 1 h ago (could not resolve host), so the board cannot tell whether it is current.`]);
});

test("a project the pass has not gone through yet says nothing", async () => {
  const { checkout } = checkoutLacking();
  assert.deepEqual(await alertsAt(checkout, Date.now() + 5 * 60 * MIN), []);
});

test("with no beforeTick, a detached checkout is reported as one nothing moves, and one on a branch is not", async () => {
  const { checkout, state, at } = behindByOne();
  const [alert] = await alertsAt(checkout, at + 61 * MIN, null);
  assert.match(alert, /is 1 commit behind origin\/main.*The project declares no beforeTick, so nothing moves it\.$/);
  state.branch = "work";
  assert.deepEqual(await alertsAt(checkout, at + 61 * MIN, null), []);
});

test("a folder that is not a git checkout says nothing", async () => {
  assert.deepEqual(await alertsAt("/nowhere/at/all", Date.now()), []);
});

test("the age is the oldest commit's, not the newest's", async () => {
  const { checkout } = checkoutLacking(AT, AT + 20 * 3_600);
  const [alert] = await alertsAt(checkout, (AT + 26 * 3_600) * 1000);
  assert.match(alert!, /is 2 commits behind origin\/main, the oldest from 26 h ago/);
});

test("a checkout whose git fails part way says nothing", async () => {
  const { checkout } = behindByOne();
  const alerts = await projectCheckoutAlerts({ hostPath: "/unused", git: failingGit, now: () => (AT + 26 * 3_600) * 1000, projects: () => [{ id: "a11ign", checkout, beforeTick: COMMAND }] });
  assert.deepEqual(alerts, []);
});
