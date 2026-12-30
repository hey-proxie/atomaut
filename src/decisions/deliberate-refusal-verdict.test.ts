import assert from "node:assert/strict";
import { test } from "node:test";

import { closesVerdictOf } from "../closes-mismatch-check/closes-mismatch-check-program.ts";
import { REPO } from "../project/project-identity.ts";
import { deliberateRefusalVerdict } from "./deliberate-refusal.ts";
import type { HostFacts } from "./deliberate-refusal-verdict.types.ts";

const BRANCH = "agent/a-pull-request-that-4770";
const HEAD = "a".repeat(40);
const OTHER_TIP = "b".repeat(40);
const AGENT = "a11ign-ai-workers";

/** The closes facts a test gives the comparison, resolving the issues it names as `resolved`. */
const facts = (resolved: number[] | null) => ({
  resolved: () => resolved, claimed: { head: () => ({ branch: BRANCH, fork: false }), rows: () => [] }, acceptance: () => ({ text: "", named: "the body" }),
  consumerFile: () => null, recent: () => null,
});

const whyOf = (verdict: ReturnType<typeof deliberateRefusalVerdict>): string => (verdict.kind === "clear" ? "" : verdict.why);

function host(fact: HostFacts = {}) {
  const pullFacts = { author: AGENT, state: "open", headSha: HEAD, headRef: "agent/a-row-1501", headRepo: REPO, baseRepo: REPO, labels: [] as string[],
    body: "Closes #1", tip: HEAD as string | "unreadable", resolved: [1] as number[] | "unreadable", pull: "ok", ...fact };
  const asked: string[][] = [];
  const run = (arguments_: string[]): string => {
    asked.push(arguments_);
    const path = arguments_[0] === "api" ? arguments_[arguments_.length > 1 && arguments_[1] === "--paginate" ? 2 : 1] : "";
    if (path === `repos/${REPO}/pulls/7`) {
      if (pullFacts.pull === "unreadable") throw new Error("HTTP 502");
      return JSON.stringify({ state: pullFacts.state, user: { login: pullFacts.author }, labels: pullFacts.labels.map((name) => ({ name })), body: pullFacts.body,
        head: { sha: pullFacts.headSha, ref: pullFacts.headRef, repo: { full_name: pullFacts.headRepo } }, base: { repo: { full_name: pullFacts.baseRepo } } });
    }
    if (path === `repos/${REPO}/git/ref/heads/${pullFacts.headRef}`) {
      if (pullFacts.tip === "unreadable") throw new Error("HTTP 404");
      return JSON.stringify({ object: { sha: pullFacts.tip } });
    }
    if (arguments_.some((argument) => argument.includes("closingIssuesReferences"))) {
      if (pullFacts.resolved === "unreadable") throw new Error("HTTP 502");
      return JSON.stringify({ data: { repository: { pullRequest: { closingIssuesReferences: { nodes: pullFacts.resolved.map((number) => (
        { number, title: "a row", repository: { nameWithOwner: REPO }, labels: { nodes: [] } })) } } } } });
    }
    if (path === `repos/${REPO}/issues/1`) return JSON.stringify({ body: "a row naming no test" });
    return "";
  };
  return { run, asked, verdict: (reads = {}) => deliberateRefusalVerdict({ number: 7, repo: REPO, run, reads }) };
}

test("#1501: a clean agent pull request -- head is the tip, no hold, a Closes GitHub honours -- is clear", () => {
  const out = host().verdict();
  assert.deepEqual(out, { kind: "clear" }, JSON.stringify(out));
});

test("#1501: a head that is not the branch's tip is REFUSED with the reason the job gave (#294), not cannot-ask", () => {
  const out = host({ tip: OTHER_TIP }).verdict();
  assert.equal(out.kind, "refused");
  assert.match(whyOf(out), /GITHUB'S HEAD IS NOT THE BRANCH TIP/);
});

test("#1501: a `hold:` label is REFUSED and names the hold", () => {
  const out = host({ labels: ["hold:ceo"] }).verdict();
  assert.equal(out.kind, "refused");
  assert.match(whyOf(out), /IS HELD/);
});

test("#1501: a `Closes` GitHub will not honour -- declared #1, resolved none -- is REFUSED, and so is the reverse `Closes: none` with a closure", () => {
  const unhonoured = host({ resolved: [] }).verdict();
  assert.equal(unhonoured.kind, "refused");
  assert.match(whyOf(unhonoured), /CLOSES MISMATCH: REFUSED/);
  const accidental = host({ body: "Closes: none -- the follow-up is another row", resolved: [1] }).verdict();
  assert.equal(accidental.kind, "refused");
  assert.match(whyOf(accidental), /CLOSES MISMATCH: REFUSED/);
});

test("#1501: a read that failed is CANNOT-ASK, never clear -- the pull, the branch tip, and GitHub's closing references", () => {
  for (const fact of [{ pull: "unreadable" }, { tip: "unreadable" }, { resolved: "unreadable" }] as HostFacts[]) {
    const out = host(fact).verdict();
    assert.equal(out.kind, "cannot-ask", `${JSON.stringify(fact)} -> ${JSON.stringify(out)}`);
  }
});

test("#1501: a fork's head, and a pull request by no org identity, are met by NEITHER refusal even with a held label and a head that is not the tip", () => {
  const broken = { tip: OTHER_TIP, labels: ["hold:ceo"], resolved: [] as number[] };
  assert.deepEqual(host({ ...broken, headRepo: "someone/a-fork" }).verdict(), { kind: "clear" });
  assert.deepEqual(host({ ...broken, author: "an-outside-contributor" }).verdict(), { kind: "clear" });
  assert.deepEqual(host({ ...broken, author: "an-outside-contributor", headRef: "agent/looks-like-ours-1" }).verdict(), { kind: "clear" });
});

test("#1501: a caller that already holds a non-org author asks GitHub NOTHING -- the outside pull request pays no read", () => {
  const movedTip = host({ tip: OTHER_TIP });
  const out = deliberateRefusalVerdict({ number: 7, repo: REPO, run: movedTip.run, author: "an-outside-contributor" });
  assert.deepEqual(out, { kind: "clear" });
  assert.equal(movedTip.asked.length, 0);
});

test("#1501: every spelling of the org's logins is an org identity, so each is refused on the same stale head", () => {
  for (const author of ["a11ign-ai-workers", "a11ign-workers[bot]", "app/a11ign-workers"]) {
    const out = host({ author, tip: OTHER_TIP }).verdict();
    assert.equal(out.kind, "refused", `${author}: ${JSON.stringify(out)}`);
  }
});

test("#1501: a pull request that is no longer open asks nothing and is clear", () => {
  assert.deepEqual(host({ state: "closed", tip: OTHER_TIP }).verdict(), { kind: "clear" });
});

test("#1501: the verdict is the CLI's own -- `closesVerdictOf` prints exactly the lines `closes-mismatch-check` would, and exits as it would", () => {
  assert.deepEqual(closesVerdictOf("Closes #1", 7, { prRepo: REPO, facts: facts([1]) }), { exit: 0, lines: ["CLOSES MISMATCH: ok -- declared and resolved agree"] });
  const refused = closesVerdictOf("Closes #1", 7, { prRepo: REPO, facts: facts([]) });
  assert.equal(refused.exit, 1);
  assert.equal(closesVerdictOf("Closes #1", 7, { prRepo: REPO, facts: facts(null) }).exit, 2);
  const viaHost = host({ resolved: [] }).verdict();
  assert.equal(whyOf(viaHost).split("\n", 1)[0], refused.lines[0]);
});
