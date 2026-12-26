// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the fake code host's rows hold the world in memory; nothing here reaches `gh` or the network (agent-org#989)
/**
 * agent-org#989: THE CLAIM HONOURS THE GATE'S `priority:emergency`, AS IT HONOURS THE CHAIRMAN'S ROW (a11ign#4793).
 *
 * The gate honours a `priority:emergency` row only while `emergencyPriority.enabled` is on, its newest `labeled` event is by a setter, its body names an OPEN
 * org-blocking incident (#5032). B4 at the claim refused such a row over a holder of its files, while the gate offered it. The claim now asks the gate's own
 * `readEmergencyPriority` which rows it honours, and yields to exactly those -- a label the gate ignores gives no yield.
 *
 * POSITIVE CONTROLS: each refusal differs from the claim in ONE fact (the setter, the incident, the option, the link), so none passes by B4 doing nothing.
 * The tool is imported only after the host file is written, as `row-claim-chairman-yield.test.ts` does it: the host file first, the tool imported after it.
 */
import { test, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import { watchedRows, type WatchedCall } from "../../plugins/fakes/watched-rows.test.support.ts";
import type { ClaimedOnly, ClaimAnswer } from "../../row-claim.types.ts";
import type { ClaimedRow, EmergencyWorld } from "./row-claim-emergency-yield.types.ts";

const SCRATCH = mkdtempSync(join(tmpdir(), "row-claim-emergency-yield-"));
after(() => rmSync(SCRATCH, { recursive: true, force: true }));
const PROJECT = join(SCRATCH, "project");
cpSync(fileURLToPath(new URL("../fixtures/row-claim-file-overlap-rule/project", import.meta.url)), PROJECT, { recursive: true });
const HOST_FILE = join(SCRATCH, "host.json");
process.env.ATOMAUT_HOST = HOST_FILE;
declare("on");
/** The two git listings a Region is read against, answered in memory: imported here, after `ATOMAUT_HOST` is set. */
const { REGION_FIXTURE_TREE, standInProjectTree } = await import("../../region-paths/project-tree.test.support.ts");
standInProjectTree(REGION_FIXTURE_TREE);
process.chdir(PROJECT);

const { sessionEligibility, claimRow } = await import("../../row-claim.ts");
const { CHAIRMAN_LOGINS, CHAIRMAN_PRIORITY_LABEL } = await import("../../work-gate/vocabulary.ts");
const { EMERGENCY_PRIORITY_LABEL, EMERGENCY_SETTER_LOGINS } = await import("../../work-gate/causes/rows-offer.ts");

const TRACKER = "a11ign/a11ign";
const AGENT_ORG = { key: "agent-org", repo: "a11ign/agent-org" };
const CHAIRMAN = CHAIRMAN_LOGINS[0];
const CEO = EMERGENCY_SETTER_LOGINS[0];
const AGENT = "a11ign-ai-workers";
const ASKER = 4764;
const HOLDER = 4738;
const INCIDENT = 889;
const SHARED = "atomaut:src/row-claim.ts";
const TEMPLATE = "\n## Acceptance\n\n```bash\ntrue\n```\n\n## Open-check\n\n```\n$ true\n```\n";
const bodyOf = (...files: string[]) => `## Region\n\n\`\`\`\n${files.join("\n")}\n\`\`\`\n${TEMPLATE}`;
/**
 * A row's body, with the `Incident:` line that names the incident it fixes (or none).
 * @param incident the incident the row fixes, as `#n`, or null for a row that names none
 */
const emergencyBody = (incident: string | null = `#${INCIDENT}`) => `${bodyOf(SHARED)}${incident === null ? "" : `\nIncident: ${incident}\n`}`;
const OPEN_BLOCKING = { state: "open", labels: ["incident"], body: "Incident: incident:claim-refusal-storm\n" };


/**
 * The claim's `run`: for `git` and the board snapshot, so a `gh` through it is a loud mistake.
 * @param command the command the claim asked to run
 */
const noGh = (command: string): string => { throw new Error(`a claim reached \`${command}\` through its run: GitHub is the code host's`); };

afterEach(() => forgetActivation());

/**
 * The refusal's text. A claim that proceeds has none, so the test fails here, as it would at the match.
 * @param reason the refusal's reason, or null when the claim proceeds
 */
function reasonText(reason: string | null | undefined): string {
  if (typeof reason !== "string") throw new TypeError("the claim gave no refusal reason");
  return reason;
}

const verdict = (world: EmergencyWorld, calls: WatchedCall[][] = [], option: "on" | "off" | "absent" = "on") => {
  declare(option);
  calls.push(fakeGh(world));
  return sessionEligibility(ASKER, `worker-${ASKER}`, { repo: TRACKER, repos: [AGENT_ORG] });
};

/**
 * The fake code host holding `world` (A11-160, step 7), as `row-claim-chairman-yield.test.ts` holds it, plus the emergency reads: the rows carrying `priority:emergency` with who added it last and their bodies, and
 * the tracker's incident items. The host is watched: `calls` are the operations the claim asked of it, with their requests, in order.
 */
function fakeGh(world: EmergencyWorld): WatchedCall[] {
  const host = createFakeCodeHost();
  const rowsWorld = host.rowsWorld;
  rowsWorld.repo = TRACKER;
  const labelled = world.labelled ?? {};
  const emergency = world.emergency ?? {};
  const claimed = new Map((world.claimed ?? []).map((row) => [row.number, row]));
  const seedRow = (number: number): void => {
    const row = claimed.get(number);
    const labels = [...(number === ASKER ? ["ready"] : []), ...(Object.hasOwn(labelled, number) ? [CHAIRMAN_PRIORITY_LABEL] : []), ...(Object.hasOwn(emergency, number) ? [EMERGENCY_PRIORITY_LABEL] : []), ...(row === undefined ? [] : ["in-progress"])];
    const body = Object.hasOwn(emergency, number) ? emergency[number].body : rowBody(number, row);
    rowsWorld.rows.set(number, fakeRow(rowsWorld, number, { title: "A row", labels, body, blockedBy: number === ASKER ? world.blockedBy ?? [] : [] }));
  };
  const numbers = new Set([ASKER, ...Object.keys(labelled).map(Number), ...Object.keys(emergency).map(Number), ...claimed.keys()]);
  for (const number of numbers) seedRow(number);
  for (const [number, actor] of Object.entries(labelled)) rowsWorld.gate.events.set(Number(number), [{ event: "labeled", label: CHAIRMAN_PRIORITY_LABEL, actor, at: "2026-10-10T08:00:00Z" }]);
  const seedEmergency = (number: string, actor: string | null): void => {
    const events = rowsWorld.gate.events.get(Number(number));
    const added = actor === null ? new Error("HTTP 502") : [{ event: "labeled" as const, label: EMERGENCY_PRIORITY_LABEL, actor, at: "2026-10-10T08:00:00Z" }];
    rowsWorld.gate.events.set(Number(number), Error.isError(added) ? added : [...(Array.isArray(events) ? events : []), ...added]);
  };
  for (const [number, { actor }] of Object.entries(emergency)) seedEmergency(number, actor);
  const incidents = Object.entries(world.incidents ?? {});
  for (const [number, item] of incidents) {
    rowsWorld.rows.set(Number(number), fakeRow(rowsWorld, Number(number), { title: "An incident", labels: item.labels, body: item.body, state: item.state === "open" ? "OPEN" : "CLOSED" }));
  }
  rowsWorld.rules.otherRepos.set(AGENT_ORG.repo, new Map((world.prs ?? []).map((pr) => [pr.number, { number: pr.number, body: pr.closes === undefined ? "" : `Closes ${TRACKER}#${pr.closes}\n`, headRefName: `agent/x-${pr.number}`,
    labels: [], isDraft: false, armed: false, merged: false, mergedAt: null, createdAt: "2026-10-10T08:00:00Z", comments: [], files: [pr.path] }])));
  const watched = watchedRows(host);
  substituteCodeHost(watched.host);
  return watched.calls;
}
/**
 * The body of a row the emergency rows do not name: the asker's own body, or the one its claimed files make, or none for a row that claims nothing.
 * @param number the row's number
 * @param row the claimed row the world holds for it, if any
 */
const rowBody = (number: number, row: ClaimedRow | undefined): string => {
  if (number === ASKER) return bodyOf(SHARED);
  return row === undefined ? "" : bodyOf(...row.files);
};

/**
 * The host declaration with the emergency option ON, OFF, or absent. Read at each call (`hostConfigPath` reads `$ATOMAUT_HOST` then), so a test sets it.
 * @param option whether the emergency option is on, off, or left out of the declaration
 */
function declare(option: "on" | "off" | "absent") {
  const emergencyPriority = option === "absent" ? {} : { emergencyPriority: { enabled: option === "on" } };
  writeFileSync(HOST_FILE, JSON.stringify({ schema: 1, home: SCRATCH, binDir: join(SCRATCH, "bin"), primary: "fixture",
    projects: [{ id: "fixture", checkout: PROJECT }],
    gh: { workers: join(SCRATCH, "workers"), leads: join(SCRATCH, "leads"), leadsHeader: [], leadsWorkspaces: [] }, ...emergencyPriority }));
}
const readsEmergencyLabel = (calls: WatchedCall[]) => calls.filter((call) => call.op === "readRowsByLabel" && call.request.label === EMERGENCY_PRIORITY_LABEL);
const honoured = (): EmergencyWorld => ({ emergency: { [ASKER]: { actor: CEO, body: emergencyBody() } }, incidents: { [INCIDENT]: OPEN_BLOCKING } });

test("(a) an emergency row the gate honours, overlapping a plain CLAIMED row, is not refused, and the holder and the incident are named", () => {
  const { reason, walked, emergency } = verdict({ ...honoured(), claimed: [{ number: HOLDER, files: [SHARED] }] });
  assert.equal(reason, null);
  assert.deepEqual(walked, [{ kind: "row", number: HOLDER }]);
  assert.match(reasonText(emergency), new RegExp(`#${INCIDENT}$`));
});

test("(a) the control: the SAME emergency row with an actor the gate does not count is refused with today's message", () => {
  const world: EmergencyWorld = { emergency: { [ASKER]: { actor: AGENT, body: emergencyBody() } }, incidents: { [INCIDENT]: OPEN_BLOCKING }, claimed: [{ number: HOLDER, files: [SHARED] }] };
  const { reason, walked } = verdict(world);
  assert.match(reasonText(reason), new RegExp(`overlaps the Region of #${HOLDER}, a row already claimed`));
  assert.deepEqual(walked, []);
});

test("(a) the control: the SAME emergency row whose incident is CLOSED is refused -- the label is expired, so it buys nothing", () => {
  const world: EmergencyWorld = { ...honoured(), incidents: { [INCIDENT]: { ...OPEN_BLOCKING, state: "closed" } }, claimed: [{ number: HOLDER, files: [SHARED] }] };
  assert.match(reasonText(verdict(world).reason), new RegExp(`overlaps the Region of #${HOLDER}`));
});

test("(a) the control: an OPEN incident that is not org-blocking buys nothing", () => {
  const world: EmergencyWorld = { ...honoured(), incidents: { [INCIDENT]: { state: "open", labels: ["incident"], body: "Incident: incident:unrelated\n" } }, claimed: [{ number: HOLDER, files: [SHARED] }] };
  assert.match(reasonText(verdict(world).reason), new RegExp(`overlaps the Region of #${HOLDER}`));
});

test("(a) the control: a row with no `Incident:` line buys nothing", () => {
  const world: EmergencyWorld = { emergency: { [ASKER]: { actor: CEO, body: emergencyBody(null) } }, incidents: { [INCIDENT]: OPEN_BLOCKING }, claimed: [{ number: HOLDER, files: [SHARED] }] };
  assert.match(reasonText(verdict(world).reason), new RegExp(`overlaps the Region of #${HOLDER}`));
});

test("(a) the control: a history that cannot be read FAILS CLOSED -- the row is refused, not honoured", () => {
  const world: EmergencyWorld = { emergency: { [ASKER]: { actor: null, body: emergencyBody() } }, incidents: { [INCIDENT]: OPEN_BLOCKING }, claimed: [{ number: HOLDER, files: [SHARED] }] };
  assert.match(reasonText(verdict(world).reason), new RegExp(`overlaps the Region of #${HOLDER}`));
});

test("(a) the control: with `emergencyPriority.enabled` unset, the honoured row is refused exactly as before, and nothing about the label is read", () => {
  const calls: WatchedCall[][] = [];
  const world: EmergencyWorld = { ...honoured(), claimed: [{ number: HOLDER, files: [SHARED] }] };
  const { reason, walked } = verdict(world, calls, "absent");
  assert.match(reasonText(reason), new RegExp(`overlaps the Region of #${HOLDER}, a row already claimed`));
  assert.deepEqual(walked, []);
  assert.deepEqual(readsEmergencyLabel(calls[0]), [], "an option that is unset reads nothing");
});

test("(a) the control: with `enabled` set to false the honoured row is refused, and nothing about the label is read", () => {
  const calls: WatchedCall[][] = [];
  const { reason } = verdict({ ...honoured(), claimed: [{ number: HOLDER, files: [SHARED] }] }, calls, "off");
  assert.match(reasonText(reason), new RegExp(`overlaps the Region of #${HOLDER}`));
  assert.deepEqual(readsEmergencyLabel(calls[0]), []);
});

test("(b) an honoured emergency row overlapping an emergency row that is ALSO honoured is refused, naming it", () => {
  const world: EmergencyWorld = { emergency: { [ASKER]: { actor: CEO, body: emergencyBody() }, [HOLDER]: { actor: CEO, body: emergencyBody() } },
    incidents: { [INCIDENT]: OPEN_BLOCKING }, claimed: [{ number: HOLDER, files: [SHARED] }] };
  const { reason, walked } = verdict(world);
  assert.match(reasonText(reason), new RegExp(`overlaps the Region of #${HOLDER}`));
  assert.deepEqual(walked, []);
});

test("(b) an honoured emergency row overlapping a claimed CHAIRMAN row is refused, naming it (the two priority rows exclude each other)", () => {
  const world: EmergencyWorld = { ...honoured(), labelled: { [HOLDER]: CHAIRMAN }, claimed: [{ number: HOLDER, files: [SHARED] }] };
  assert.match(reasonText(verdict(world).reason), new RegExp(`overlaps the Region of #${HOLDER}`));
});

test("(c) a chairman row overlapping a plain claimed row is still not refused with the option ON, and its yield is named as the chairman's", () => {
  const { reason, walked, emergency } = verdict({ labelled: { [ASKER]: CHAIRMAN }, claimed: [{ number: HOLDER, files: [SHARED] }] });
  assert.equal(reason, null);
  assert.deepEqual(walked, [{ kind: "row", number: HOLDER }]);
  assert.equal(emergency, null, "the chairman's yield is not an emergency one");
});

test("(c) a chairman row with the emergency option ON and no emergency row gives the same verdict as with the option absent", () => {
  const world: EmergencyWorld = { labelled: { [ASKER]: CHAIRMAN }, claimed: [{ number: HOLDER, files: [SHARED] }] };
  assert.deepEqual(verdict(world, undefined, "on"), verdict(world, undefined, "absent"));
});

const claimWith = (world: EmergencyWorld, calls: WatchedCall[][], option: "on" | "off" | "absent" = "on") => {
  declare(option);
  calls.push(fakeGh(world));
  return claimRow(ASKER, `worker-${ASKER}`, {
    run: noGh as never, moveStatus: () => ({ moved: true }), drained: [], instance: { spare: false, rows: [] }, persistent: false,
    tracker: { key: "", repo: TRACKER },
  } as never);
};
const commentsOn = (calls: WatchedCall[][]) => calls[0].filter((call) => call.op === "postRowComment").map((call) => call.request.body as string);

test("(d) an honoured emergency row's claim goes ahead and leaves a note naming the incident and the holder it walked past", () => {
  const calls: WatchedCall[][] = [];
  const result = claimWith({ ...honoured(), claimed: [{ number: HOLDER, files: [SHARED] }] }, calls) as ClaimedOnly;
  assert.equal(result.claimed, true);
  const notes = commentsOn(calls).filter((body) => /B4 yielded to an emergency row/.test(body));
  assert.equal(notes.length, 1, "one note, on the row");
  assert.match(notes[0], new RegExp(`row #${HOLDER}`));
  assert.match(notes[0], new RegExp(`#${INCIDENT}`));
});

test("(d) the control: the same claim with the option unset is NOT claimed, and writes no emergency note", () => {
  const calls: WatchedCall[][] = [];
  const result = claimWith({ ...honoured(), claimed: [{ number: HOLDER, files: [SHARED] }] }, calls, "absent") as ClaimAnswer;
  assert.equal(result.claimed, false);
  assert.match(result.reason ?? "", new RegExp(`overlaps the Region of #${HOLDER}`));
  assert.deepEqual(commentsOn(calls).filter((body) => /B4 yielded/.test(body)), []);
});

test("(d) with no overlap the claim reads no emergency label at all", () => {
  const calls: WatchedCall[][] = [];
  const { reason } = verdict({ ...honoured(), claimed: [{ number: HOLDER, files: ["atomaut:src/elsewhere.ts"] }] }, calls);
  assert.equal(reason, null);
  assert.deepEqual(readsEmergencyLabel(calls[0]), [], "a claim that overlaps nothing asks nothing new");
  const overlapping: WatchedCall[][] = [];
  verdict({ ...honoured(), claimed: [{ number: HOLDER, files: [SHARED] }] }, overlapping);
  assert.ok(readsEmergencyLabel(overlapping[0]).length > 0, "the control: an overlap DOES ask, so the emptiness above is a reading");
});
