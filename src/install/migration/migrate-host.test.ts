// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the planner is given each host file as text, and the one write is injected; no program is started (`doctor` as its own process is in `migrate-host-doctor.e2e.test.ts`)
import { test } from "node:test";
import assert from "node:assert/strict";
import { describeMoves, migrateHost, planHostFix, writeHostFix } from "./migrate-host.ts";
import { parseHostConfig } from "../../host/host-config.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { parseTicketSettings } from "../../ticket-mode/settings/settings.ts";
import { AGENTS_HOST, BASE, DESIGN, LINEAR, TICKET_ONLY_FILE, WORK_HOST } from "./host-shapes.test.support.ts";
import { TicketSettingsRefusal } from "../../ticket-mode/settings/settings-refusal.ts";

const text = (host: unknown) => JSON.stringify(host, null, 2);

/**
 * The flat settings a host file reads, without the providers: what the migration must keep.
 * @param host the host file, read as JSON
 */
function flatSettingsOf(host: unknown) {
  const settings = withoutKeys(parseTicketSettings(host), "providers");
  return { ...settings, connectors: [...settings.connectors].toSorted(compareCodeUnits) };
}

/**
 * The move a host file makes, which the test asserts it makes: the file's text, and the moves.
 * @param host the host file, as an object that is written out as text
 */
async function moveOf(host: unknown) {
  const fix = await planHostFix(text(host));
  assert.ok(fix.kind === "move", `${fix.kind} is not a move: ${JSON.stringify(fix)}`);
  return fix;
}

for (const [name, host] of [["the agents host", AGENTS_HOST], ["the work host", WORK_HOST]] as const) {
  test(`${name}: doctor --fix moves every old key to its block, and the new file reads the same settings and the same host`, async () => {
    const { text: migratedText } = await moveOf(host);
    const migrated = JSON.parse(migratedText);
    assert.deepEqual(flatSettingsOf(migrated), flatSettingsOf(host), "the ticket settings are the same");
    assert.deepEqual(parseHostConfig(migratedText), parseHostConfig(text(host)), "the host file reads the same gh wrapper, units and identities");
    for (const old of ["linearKey", "workingState", "publish", "reviewer", "port", "uiPort", "terminal", "serve", "servePorts"]) {
      assert.equal(Object.hasOwn(migrated.tickets, old), false, `tickets.${old} is gone from the file`);
    }
    assert.equal(Object.hasOwn(migrated, "gh"), false, "gh moved into the code host block");
    assert.equal(Object.hasOwn(migrated, "github"), false, "github moved into the code host block");
    assert.equal(migrated._what, host._what, "prose keys stay, where they were");
  });

  test(`${name}: a second run finds nothing to move, so running it again changes nothing`, async () => {
    const { text: movedText } = await moveOf(host);
    const plan = await planHostFix(movedText);
    assert.equal(plan.kind, "nothing");
  });
}

test("the work host's Linear reads move to the tracker, and the design tool stays in tickets.connectors", async () => {
  const { text: workText } = await moveOf(WORK_HOST);
  const migrated = JSON.parse(workText);
  assert.deepEqual(migrated.tickets.providers.tracker.connectors, [LINEAR]);
  assert.deepEqual(migrated.tickets.connectors, [DESIGN], "the design tool is not the tracker's");
  assert.equal(migrated.tickets.providers.publish.provider, "slack", "a publish block names slack");
  assert.equal(migrated.tickets.providers.reviewer, undefined, "no reviewer alias, so no reviewer block");
});

test("a block that already holds an alias's value leaves the alias to be removed, with nothing copied", async () => {
  const host = { ...AGENTS_HOST, tickets: { ...AGENTS_HOST.tickets, linearKey: { path: "/k" }, providers: { tracker: { provider: "linear", key: { path: "/k" } } } } };
  const fix = await moveOf(host);
  const migrated = JSON.parse(fix.text);
  assert.deepEqual(migrated.tickets.providers.tracker.key, { path: "/k" });
  assert.match(describeMoves(fix.moves).join("\n"), /tickets\.linearKey: the same value is already at tickets\.providers\.tracker\.key, so tickets\.linearKey is only removed/);
});

test("a host file the ticket settings refuse is not migrated: two refusals would agree by their text and prove nothing", async () => {
  const fix = await planHostFix(text({ ...AGENTS_HOST, tickets: { ...AGENTS_HOST.tickets, max: "three" } }));
  assert.equal(fix.kind, "refused");
  if (fix.kind !== "refused") return;
  assert.match(fix.reason, /the ticket settings refuse, so there are no settings to keep/);
});

test("a host file whose blocks and aliases disagree is refused by name, and nothing is migrated", async () => {
  const host = { ...AGENTS_HOST, tickets: { ...AGENTS_HOST.tickets, providers: { tracker: { provider: "linear", key: { path: "/other" } } } } };
  await assert.rejects(planHostFix(text(host)), (error: unknown) => error instanceof TicketSettingsRefusal && error.field === "tickets.linearKey");
});

/** The machine facts without the top-level `gh`, which is an alias once it is read through the code host's block. */
const TICKETS_ONLY = withoutKeys(BASE, "gh");

test("a host file with no alias to move says so, and has nothing to write", async () => {
  const fix = await planHostFix(text({ ...TICKETS_ONLY, tickets: { providers: { tracker: { provider: "linear" } } } }));
  assert.equal(fix.kind, "nothing");
});

test("a connector list with no Linear pattern stays in tickets.connectors, and no block is added for it", async () => {
  const { host } = migrateHost({ ...TICKETS_ONLY, tickets: { connectors: [DESIGN] } });
  assert.deepEqual((host.tickets as Record<string, unknown>).connectors, [DESIGN]);
  assert.equal(Object.hasOwn(host.tickets as object, "providers"), false, "no block is added for no alias");
});

test("the backup is kept beside the host file, mode 0600, under the UTC time the move was made, before the new file replaces it", async () => {
  const calls: Array<[string, unknown, number]> = [];
  const backup = writeHostFix("/home/agent/.agent-org/host.json", "old", {
    after: "new",
    mode: 0o644,
    now: new Date("2026-10-20T21:30:05.123Z"),
    write: (path, body, mode) => {
      calls.push([path, body, mode]);
    },
  });
  assert.equal(backup, "/home/agent/.agent-org/host.json.before-providers-2026-10-20T21-30-05-123Z");
  assert.deepEqual(calls, [
    [backup, "old", 0o600],
    ["/home/agent/.agent-org/host.json", "new", 0o644],
  ], "the backup is written first, and the host file keeps its mode");
});

test("a line the move removes and adds is named, so the dry run shows the change", async () => {
  const fix = await moveOf(WORK_HOST);
  assert.ok(fix.lines.some((line) => line.startsWith("+ ") && line.includes("providers")), "the new block's lines are added");
  assert.ok(fix.lines.some((line) => line.startsWith("- ") && line.includes("linearKey")), "the old key's line is removed");
});

test("A11-144: a ticket-only host with no primary is migrated by the planner, which loads no project declaration", async () => {
  const fix = await moveOf(TICKET_ONLY_FILE);
  assert.deepEqual(fix.moves.map(({ old }) => old), ["tickets.linearKey", "tickets.port"]);
});

test("A11-447: doctor --fix on a GitHub Issues host that still holds tickets.linearKey has nothing to move, where it used to plan a move into a block that refuses it", async () => {
  const base = withoutKeys(BASE, "gh");
  const host = { ...base, tickets: { linearKey: { path: "/k/linear" }, providers: { tracker: { provider: "github-issues", repo: "acme/tracker", token: { path: "/k/github.token" } } } } };
  assert.deepEqual(migrateHost(host).moves, []);
  const plan = await planHostFix(text(host));
  assert.equal(plan.kind, "nothing");
});

test("a host file that declares projects and no primary is refused by name, though it has aliases to move", async () => {
  const fix = await planHostFix(text(withoutKeys(AGENTS_HOST, "primary")));
  assert.equal(fix.kind, "refused");
  assert.match(fix.kind === "refused" ? fix.reason : "", /declares projects and no `primary`/);
});
