/**
 * Calls that name no repository, such as the merge and the auto-merge read, are aimed at the checkout's own repository, so the expected list writes them as (own).
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { liftableHolds, staleWaits } from "../../holds/wait-condition.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { holdOverFake } from "../../plugins/fakes/pulls/pr-hold-cli.test.support.ts";
import { homeProjectDeclaration } from "../../project/project-config.ts";
import { referencesOf, WAIT_MARKER } from "../../wait-condition/declared-waits.ts";
import { waitItemOf } from "../../wait-condition/wait-item.ts";
import { BOTH_HELD, FIRST, heldPr, KEYED, PR } from "./pr-hold-any-declared-repository.test.support.ts";
import type { Repos } from "./pr-hold-any-declared-repository.test.support.types.ts";
import type { Fact } from "./pr-hold-any-declared-repository.types.ts";

afterEach(() => forgetActivation());

const PROJECT = { first: FIRST, keyed: { "agent-org": KEYED } };
const BOTH_FREE = (): Repos => ({ [FIRST]: { prs: { [PR]: { labels: [], comments: [], armed: true } } }, [KEYED]: { prs: { [PR]: { labels: [], comments: [], armed: true } } } });

async function assertRefusedWritesNothing(name: string, argv: string[]) {
  const refused = await hold(BOTH_FREE(), ...argv);
  assert.equal(refused.status, 2, `${name}: ${refused.stdout}${refused.stderr}`);
  assert.match(refused.stderr, /REFUSING/, name);
  assert.deepEqual(refused.asked, [], `${name}: nothing was asked of the code host`);
  assert.deepEqual(refused.repos, BOTH_FREE(), `${name}: nothing was written`);
}

/**
 * Runs `pr-hold.ts` over the fake code host holding `repos` (a call that names no repository is aimed at the first), and returns what it said, the operations it asked and what the repositories hold afterwards.
 * @param repos the repositories, each with its pull requests, as the fake holds them before the run
 * @param argv the command's arguments, as the operator typed them
 */
async function hold(repos: Repos, ...argv: string[]) {
  const run = await holdOverFake(PROJECT, { home: FIRST, repos: Object.fromEntries(Object.entries(repos).map(([repository, { prs }]) => [repository, { pulls: prs }])) }, ...argv);
  return { status: run.status, stdout: run.stdout, stderr: run.stderr, asked: run.asked,
    repos: Object.fromEntries(Object.entries(run.repos).map(([repository, { pulls }]) => [repository, { prs: pulls }])) as Repos };
}

const UNTIL = "merged a11ign/agent-org#148";
const markerBody = (until: string) => `${WAIT_MARKER}\nHeld by \`ceo\`.\nWaiting-for: ${until}`;
const MADE_WITH = '(made with "This PR is HELD by ceo and must not merge.")';

test("POSITIVE CONTROL (1) TAKE: `--repo-key=agent-org` writes the label and the marker on `a11ign/agent-org`, on no other repository, and every call is aimed there", async () => {
  const taken = await hold(BOTH_FREE(), PR, "--repo-key=agent-org", "--session=ceo", `--until=${UNTIL}`);
  assert.equal(taken.status, 0, `${taken.stderr}\n${taken.asked.join("\n")}`);
  assert.deepEqual(taken.repos[KEYED].prs[PR].labels, ["hold:ceo", "rearm-on-release"], "the hold, and the mark that makes the release re-arm what the take disarmed");
  assert.deepEqual(taken.repos[KEYED].prs[PR].comments, [markerBody(UNTIL)], "the marker, in the exact shape the gate reads");
  assert.equal(taken.repos[KEYED].prs[PR].armed, false, "the take disarmed THAT pull request");
  assert.deepEqual(taken.repos[FIRST].prs[PR], { labels: [], comments: [], armed: true }, "the same number in the first repository is exactly as it was");
  assert.match(taken.stdout, /agent-org#149 is now held by ceo/, "the message names the repository's pull request, not `#149`");
  assert.ok(taken.asked.length >= 8, "the read-back, the marker and the disarm all ran");
  assert.deepEqual(taken.asked.filter((call) => !call.endsWith(`${KEYED}#${PR}`)), [], "no call falls back to the first repository, the merge and the auto-merge read included");
});

test("`owner/repo#n` names the same pull request as the key, and a report with no session reads the keyed one", async () => {
  const taken = await hold(BOTH_FREE(), `${KEYED}#${PR}`, "--session=ceo");
  assert.equal(taken.status, 0, taken.stderr);
  assert.deepEqual(taken.repos[KEYED].prs[PR].labels, ["hold:ceo", "rearm-on-release"]);
  assert.deepEqual(taken.repos[FIRST].prs[PR].labels, []);
  const report = await hold(BOTH_HELD(), "--repo-key=agent-org", PR);
  assert.equal(report.stdout, "agent-org#149 is held by ceo.\n");
  assert.equal(report.asked.length, 1, "a report writes nothing");
});

test("(2) THE FIRST REPOSITORY IS UNCHANGED: no key writes on `a11ign/a11ign` with exactly the calls it made before", async () => {
  const expected = [
    `holdTargetRowOf ${FIRST}#148`,
    `heldPullLabelsOf ${FIRST}#${PR}`,
    `editHeldPullLabel add hold:ceo ${MADE_WITH} ${FIRST}#${PR}`,
    `heldPullLabelsOf ${FIRST}#${PR}`,
    `commentOnPull ${FIRST}#${PR}`,
    `readPullComments ${FIRST}#${PR}`,
    `autoMergeOfHeldPull ${FIRST}#${PR}`,
    `disarmHeldPull (own)#${PR}`,
    `autoMergeRequestOfHeldPull (own)#${PR}`,
    `editHeldPullLabel add rearm-on-release ${FIRST}#${PR}`,
    `heldPullLabelsOf ${FIRST}#${PR}`,
  ];
  const taken = await hold(BOTH_FREE(), PR, "--session=ceo", "--until=closed #148");
  assert.equal(taken.status, 0, taken.stderr);
  assert.deepEqual(taken.asked, expected);
  assert.deepEqual(taken.repos[FIRST].prs[PR].labels, ["hold:ceo", "rearm-on-release"]);
  assert.deepEqual(taken.repos[KEYED].prs[PR], { labels: [], comments: [], armed: true }, "and the keyed repository is untouched");
  assert.match(taken.stdout, /^#149: it was unheld$/m, "a first-repository message still says `#149`");
});

test("(2) the empty key IS the first repository: `--repo-key=` makes exactly the calls no key makes", async () => {
  const plain = await hold(BOTH_FREE(), PR, "--session=ceo", "--until=closed #148");
  const spelled = await hold(BOTH_FREE(), PR, "--repo-key=", "--session=ceo", "--until=closed #148");
  assert.equal(spelled.status, 0, spelled.stderr);
  assert.deepEqual(spelled.asked, plain.asked);
});

test("a line naming no pull request, and an unreadable `--until`, are refused before the code host is asked anything", async () => {
  await assertRefusedBeforeAsking(["--session=ceo"]);
  await assertRefusedBeforeAsking([PR, "--session=ceo", "--until=soon"]);
});

async function assertRefusedBeforeAsking(argv: string[]) {
  const refused = await hold(BOTH_FREE(), ...argv);
  assert.equal(refused.status, 2, refused.stderr);
  assert.deepEqual({ stdout: refused.stdout, asked: refused.asked, repos: refused.repos }, { stdout: "", asked: [], repos: BOTH_FREE() });
}

test("labels that cannot be read are CANNOT SAY: the one read is asked and no hold is taken", async () => {
  const refused = await hold(BOTH_FREE(), "999", "--session=ceo");
  assert.equal(refused.status, 2, refused.stderr);
  assert.match(refused.stderr, /^CANNOT SAY who holds #999/);
  assert.deepEqual({ asked: refused.asked.length, repos: refused.repos }, { asked: 1, repos: BOTH_FREE() });
});

test("(3) REFUSAL: a key or a repository the project does not declare is refused naming the declared ones, with nothing written and nothing asked of the code host", async () => {
  const refusals: [string, string[]][] = [
    ["a key", [PR, "--repo-key=nowhere", "--session=ceo"]],
    ["an `owner/repo#n` form", ["someone/else#149", "--session=ceo"]],
    ["a key and a repository that are two repositories", [`${FIRST}#${PR}`, "--repo-key=agent-org", "--session=ceo"]],
  ];
  const control = await hold(BOTH_FREE(), PR, "--repo-key=agent-org", "--session=ceo");
  assert.equal(control.status, 0, "the same line with a declared key writes, so the refusals below are not a command that cannot write");
  for (const [name, argv] of refusals) await assertRefusedWritesNothing(name, argv);
  const unknown = await hold(BOTH_FREE(), PR, "--repo-key=nowhere", "--session=ceo");
  assert.match(unknown.stderr, /Declared: \(none: the first\) = a11ign\/a11ign, agent-org = a11ign\/agent-org\./, "it names the declared keys");
});

test("(4) RELEASE with the key removes the label and re-arms in `a11ign/agent-org` only", async () => {
  const released = await hold(BOTH_HELD(), PR, "--repo-key=agent-org", "--session=ceo", "--release");
  assert.equal(released.status, 0, `${released.stderr}\n${released.asked.join("\n")}`);
  assert.deepEqual(released.repos[KEYED].prs[PR], { labels: [], comments: [], armed: true }, "released, re-armed, and the mark spent");
  assert.deepEqual(released.repos[FIRST].prs[PR], heldPr(), "the first repository's pull request keeps its hold and its mark");
  assert.deepEqual(released.asked.filter((call) => !call.endsWith(`${KEYED}#${PR}`)), [], "the re-arm's merge and read-back are aimed too");
  assert.ok(released.asked.some((call) => call.startsWith("armHeldPull")), "and the re-arm ran, so the line above is not vacuous");
});

const HOUR_MS = 3_600_000;
const NOW = Date.parse("2026-10-04T16:00:00Z");
const resolved = (state: "closed" | "merged"): Fact => ({ state, labels: [], resolvedAt: NOW - HOUR_MS, changedAt: NOW - HOUR_MS });
/**
 * A held pull request of `agent-org`, as the gate tags it, declaring `waits` in its hold marker.
 * @param labels the names of the pull request's labels
 * @param waits the conditions written after `Waiting-for:` in its hold marker
 */
function keyedPr(labels: string[], waits: string[]) {
  return { number: 149, repoKey: "agent-org", repo: KEYED, labels: labels.map((name) => ({ name })), body: "", updatedAt: new Date(NOW - 2 * HOUR_MS).toISOString(),
    comments: waits.length > 0 ? [{ createdAt: new Date(NOW - 3 * HOUR_MS).toISOString(), body: `${WAIT_MARKER}\nHeld by \`ceo\`.\n${waits.map((w) => `Waiting-for: ${w}`).join("\n")}` }] : [] };
}

test("the host's declaration declares `agent-org`, which the lift tests below are read against", () => {
  assert.ok(homeProjectDeclaration().code.some((entry) => entry.key === "agent-org" && entry.repo === KEYED), "set ATOMAUT_HOST to a host whose project declares `agent-org`");
});

test("`liftableHolds` lifts a keyed item only for a key it is told is declared", () => {
  const stale = staleWaits({ items: [waitItemOf(keyedPr(["hold:ceo"], [UNTIL]), "pr")], facts: { items: { "a11ign/agent-org#148": resolved("merged") } }, now: NOW });
  assert.equal(liftableHolds(stale, NOW, new Set(["agent-org"])).lifts.length, 1);
  assert.equal(liftableHolds(stale, NOW).lifts.length, 0, "with no declared keys it is the old behaviour");
  assert.equal(liftableHolds(stale, NOW, new Set(["documents"])).lifts.length, 0, "another repository's key declares nothing for this one");
});

test("(7) A BARE `#148` ON A KEYED PULL REQUEST IS `agent-org#148`, and on a first-repository item it is still `#148`", () => {
  const bare = keyedPr(["hold:ceo"], ["merged #148"]);
  assert.deepEqual(referencesOf([waitItemOf(bare, "pr")]).map((r) => r.key), ["a11ign/agent-org#148"]);
  assert.deepEqual(referencesOf([waitItemOf({ ...bare, repoKey: undefined, repo: undefined }, "pr")]).map((r) => r.key), ["#148"]);
});
