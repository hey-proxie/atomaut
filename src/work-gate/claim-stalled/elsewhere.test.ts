/**
 * Pull requests of the other tracked repository, tagged with its key: the claim's readings, the release, and the text of the order.
 */
import { afterEach, test } from "node:test";



import assert from "node:assert/strict";
import { readElsewherePrs } from "../reads.ts";



import { performRelease } from "../../wake/ci-class-and-spares.ts";



import { GONE_CONFIRM_MS, claimReading, claimFactsFrom, readClaim } from "../../claim-stall/stall-causes-and-claim-readings.ts";



import { claimStalledOrders } from "../../claims/claim-stall.ts";



import { forgetActivation } from "../../plugins/active.ts";



import { BRANCH, GONE_LISTING, NOW, OPEN_PR, REPO, STALL, ago, claim, host, iso, releaseHost, tickWith, withOpenPr } from "./claim-stalled-fixture.ts";
import type { Facts } from "./claim-stalled-fixture.types.ts";



afterEach(() => forgetActivation());

/** `a11ign/agent-org`'s #38 for #3039: the row is in one repository, the work and its pull request in the other. */
const ELSEWHERE_PR = { number: 38, headRefName: BRANCH, repoKey: "agent-org", repo: "a11ign/agent-org", reviewDecision: "APPROVED" };
const CLEAN = { commit: null, refExists: false, worktreeExists: false } as const;

test("#3075 (8) an OPEN edge and an empty home list do NOT release a claim whose branch has an open PR in the OTHER repository: it reads `pr-owned`", () => {
  const held = tickWith(CLEAN, [claim(20)], { blockedBy: [2258], elsewhere: { open: [ELSEWHERE_PR], merged: [] } });
  assert.deepEqual(held.orders, []);
  const facts = claimFactsFrom({ row: 2407, session: "worker-7", waiting: null, blockedBy: [2258], comments: [claim(20)], openPrs: [], mergedPrs: [],
    elsewhere: { open: [ELSEWHERE_PR], merged: [] }, repo: REPO }, host(CLEAN).io) as Facts;
  assert.equal(readClaim(facts, { now: NOW, restartAt: null, nudge: null, agents: null, goneSince: null, idleSince: null }).kind, "pr-owned");
  assert.deepEqual(facts.ownPrs, [ELSEWHERE_PR], "the idle-claimant overlay is handed the pull request too, whichever repository it is in");
});

test("#3075 (8) POSITIVE CONTROLS: no PR in either repository IS still released; a PR in THIS repository is unchanged; another row's PR over there is nobody's", () => {
  const none = tickWith(CLEAN, [claim(20)], { blockedBy: [2258], elsewhere: { open: [], merged: [] } });
  assert.equal(none.orders[0].release!.why, "blocked", "the rule keeps firing for its real subject");
  assert.deepEqual(none.orders[0].release!.edges, [2258]);
  const home = { number: 9, headRefName: BRANCH };
  assert.deepEqual(tickWith(CLEAN, [claim(20)], { blockedBy: [2258], prs: [home], elsewhere: { open: [], merged: [] } }).orders, [], "home PR, other repo empty");
  assert.deepEqual(tickWith(CLEAN, [claim(20)], { blockedBy: [2258], prs: [home] }).orders, [], "home PR, a project with one code repository: exactly as before");
  const other = { ...ELSEWHERE_PR, headRefName: "agent/some-other-row-2500" };
  assert.equal(tickWith(CLEAN, [claim(20)], { blockedBy: [2258], elsewhere: { open: [other], merged: [] } }).orders[0].release!.why, "blocked");
  assert.equal(tickWith(CLEAN, [claim(20)], { blockedBy: [2258] }).orders[0].release!.why, "blocked", "no `elsewhere` at all: the single-repository project");
});

test("#3075 an OTHER repository whose open list could not be read SKIPS the claim with a reason, and never releases it", () => {
  const unread = tickWith(CLEAN, [claim(20)], { blockedBy: [2258], elsewhere: { open: null, merged: [] } });
  assert.deepEqual(unread.orders, []);
  assert.match(unread.log.join(""), /#2407: the other tracked repository's open pull requests could not be read.* -- not evaluated\./);
  assert.equal(tickWith(CLEAN, [claim(20)], { blockedBy: [2258], elsewhere: { open: [], merged: [] } }).orders.length, 1,
    "CONTROL: the same claim with the list read as empty IS released, so the skip is the unread list's and nothing else's");
  const stalled = tickWith({ commit: 40, push: 40 }, [claim(600)], { elsewhere: { open: null, merged: null } });
  assert.deepEqual(stalled.orders, [], "and a quiet claim is not nudged on a list it could not read either");
});

test("#3075 (10) a PR MERGED in the other repository releases like a home one, and an unread merged list there costs a release, never causes one", () => {
  const merged = [{ number: 38, headRefName: BRANCH, mergedAt: iso(ago(30)), repoKey: "agent-org", repo: "a11ign/agent-org" }];
  const { orders } = tickWith({ commit: 40, push: 40 }, [claim(600)], { merged: [], elsewhere: { open: [], merged } });
  assert.equal(orders[0].release!.why, "merged");
  assert.equal(orders[0].release!.mergedPr, 38);
  assert.equal(tickWith({ commit: 40, push: 40 }, [claim(600)], { merged: [], elsewhere: { open: [ELSEWHERE_PR], merged } }).orders.length, 0,
    "CONTROL: with a second open PR for the row over there it is not released, as for a home one");
  assert.equal(tickWith({ commit: 40, push: 40 }, [claim(600)], { merged: [], elsewhere: { open: [], merged: null } }).orders.length, 0, "unread: no release");
  const homeMerged = [{ number: 2497, headRefName: BRANCH, mergedAt: iso(ago(30)) }];
  assert.equal(tickWith({ commit: 40, push: 40 }, [claim(600)], { merged: homeMerged, elsewhere: { open: [], merged: null } }).orders[0].release!.mergedPr, 2497,
    "and the home list that WAS read still counts when the other one was not");
});

/**
 * A key is the repository's, and `#38` alone is read as the HOME repository's: `agent-org#38` has `#38` inside it, so the bare form is "not preceded by a key".
*/
const BARE = () => new RegExp(String.raw`(^|[^\w-])#38\b`);
const MERGED_ELSEWHERE = [{ number: 38, headRefName: BRANCH, mergedAt: iso(ago(30)), repoKey: "agent-org", repo: "a11ign/agent-org" }];
const goneWith = (ownPrs: object[]) => {
  const facts = { ...withOpenPr(), openPrs: ownPrs.length, ownPrs } as Facts;
  const reading = claimReading(facts, { now: NOW, restartAt: null, nudge: null, agents: GONE_LISTING, goneSince: NOW - GONE_CONFIRM_MS, idleSince: null });
  return claimStalledOrders([{ facts, reading }], NOW)[0];
};

test("#3076 a MERGED release for a pull request in another repository reads `agent-org#38` in the order's prompt, and the number stays a number", () => {
  const { orders } = tickWith({ commit: 40, push: 40 }, [claim(600)], { merged: [], elsewhere: { open: [], merged: MERGED_ELSEWHERE } });
  assert.match(orders[0].prompt, /agent-org#38 merged and the row stayed open/);
  assert.doesNotMatch(orders[0].prompt, BARE(), "no bare `#38`, which is a pull request of the HOME repository");
  assert.equal(orders[0].release!.mergedPr, 38);
});

test("#3076 CONTROL: a MERGED release for a HOME pull request is byte-identical to today's, with no repository field on it", () => {
  const merged = [{ number: 2497, headRefName: BRANCH, mergedAt: iso(ago(30)) }];
  const { orders } = tickWith({ commit: 40, push: 40 }, [claim(600)], { merged, elsewhere: { open: [], merged: [] } });
  assert.match(orders[0].prompt, /held by worker-7: #2497 merged and the row stayed open\.$/);
  assert.equal("mergedPrRepoKey" in orders[0].release!, false);
  assert.deepEqual(orders[0].release!.mergedPr, 2497);
});

test("#3076 a GONE release with open pull requests names each by its key, a home one as it always was, and `openPrs` stays numbers", () => {
  const elsewhere = { number: 38, headRefName: BRANCH, repoKey: "agent-org", repo: "a11ign/agent-org" };
  const only = goneWith([elsewhere]);
  assert.match(only.prompt, /agent-org#38 is still open/);
  assert.doesNotMatch(only.prompt, BARE());
  assert.deepEqual(only.release!.openPrs, [38]);
  const both = goneWith([OPEN_PR, elsewhere]);
  assert.match(both.prompt, /#9, agent-org#38 is still open/, "the home number keeps its bare spelling beside the qualified one");
  assert.deepEqual(both.release!.openPrs, [9, 38]);
  const home = goneWith([OPEN_PR]);
  assert.match(home.prompt, /and #9 is still open/);
  assert.equal("openPrRepoKeys" in home.release!, false, "CONTROL: a home-only release carries no key field, so it is today's order");
});

test("#3076 the release COMMENT wake.ts writes carries the key for a merged and for an open pull request elsewhere, and is today's for a home one", () => {
  const merged = releaseHost();
  performRelease({ ...STALL, why: "merged", mergedPr: 38, mergedPrRepoKey: "agent-org", answer: "product-manager" }, merged.deps);
  assert.match(merged.comment(), /agent-org#38 MERGED and this row stayed open/);
  assert.doesNotMatch(merged.comment(), BARE());
  const home = releaseHost();
  performRelease({ ...STALL, why: "merged", mergedPr: 2497, answer: "product-manager" }, home.deps);
  assert.match(home.comment(), /and #2497 MERGED and this row stayed open/);
  const open = releaseHost({ labels: ["in-progress", "session:worker-7"], wasNotReady: true });
  performRelease({ ...STALL, why: "gone", idleMinutes: null, nudgedAt: null, openPrs: [9, 38], openPrRepoKeys: [undefined, "agent-org"], answer: "product-manager" }, open.deps);
  assert.match(open.comment(), /#9, agent-org#38 is OPEN/);
  assert.doesNotMatch(open.comment(), BARE());
});

test("#3075 the gate reads the other repositories ONCE, by the scope enumeration's own readers, tagged with the key, and `null` when one was refused", () => {
  const scopes = [{ key: "", code: { repo: "a11ign/a11ign" }, tracker: { repo: "a11ign/a11ign" } }, { key: "agent-org", code: { repo: "a11ign/agent-org" }, tracker: null }];
  const asked: (string | undefined)[] = [];
  const run = (arguments_: string[], repository?: string) => {
    asked.push(repository);
    // eslint-disable-next-line unicorn/prefer-minimal-ternary -- the two replies differ in shape (a merged pull request carries its merge time), so the ternary chooses the whole reply
    return JSON.stringify(arguments_.includes("merged") ? [{ number: 7, headRefName: "agent/x-1", mergedAt: iso(NOW) }] : [{ number: 38, headRefName: BRANCH }]);
  };
  const read = readElsewherePrs({ scopes, run: run as never })!;
  assert.deepEqual(asked, ["a11ign/agent-org", "a11ign/agent-org"], "only the OTHER repository is asked, once per list");
  assert.deepEqual(read.open, [{ number: 38, headRefName: BRANCH, repoKey: "agent-org", repo: "a11ign/agent-org" }]);
  assert.equal(read.merged![0].repoKey, "agent-org");
  assert.equal(readElsewherePrs({ scopes: [scopes[0]], run: run as never }), undefined, "CONTROL: a project with one code repository has no `elsewhere`, and asks nothing");
  const refused = readElsewherePrs({ scopes, run: (() => { throw new Error("HTTP 403"); }) as never })!;
  assert.deepEqual([refused.open, refused.merged], [null, null], "a refusal is `null`, never `[]`");
});
