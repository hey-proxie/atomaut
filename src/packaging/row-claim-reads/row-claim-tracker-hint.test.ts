// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the fake code host's rows refuse the read; no GitHub call is made, and nothing imported reaches the real `gh`.
import { after, afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fetchLabels, recordClaimRefusal, trackerFor } from "../../row-claim-program.ts";
import { CLAIM_REFUSED_KIND } from "../../failures/failure-ledger.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import type { DeclaredTrackers } from "./row-claim-tracker-hint.types.ts";

afterEach(() => forgetActivation());

/**
 * The code host refuses the read of a row with what `gh` threw.
 * @param error the error `gh` threw
 */
function refuseRead(error: Error): void {
  const host = createFakeCodeHost();
  host.rowsWorld.failures.set("readRestRow", error);
  substituteCodeHost(host);
}

const SCRATCH = mkdtempSync(join(tmpdir(), "row-claim-tracker-hint-"));
after(() => rmSync(SCRATCH, { recursive: true, force: true }));

/** The project's trackers as atomaut declares them: the primary (the empty key) and agent-org. */
const PROJECT = { tracker: [{ key: "", repo: "a11ign/a11ign" }, { key: "agent-org", repo: "a11ign/agent-org" }] };
/** A declaration whose owner is unique to one tracker. */
const ONE_OWNER = { tracker: [{ key: "", repo: "a11ign/a11ign" }, { key: "agent-org", repo: "acme/agent-org" }] };
/** A declaration whose repository name is unique to one tracker. */
const NVDA = { tracker: [{ key: "", repo: "a11ign/a11ign" }, { key: "nvda-worker", repo: "a11ign/nvda" }] };

/**
 * The reason a key the declaration does not hold is refused with, or the test fails because the key resolved.
 * @param key the tracker key that is not declared
 * @param declaration the trackers the project declares
 * @param declaration.tracker the declared trackers, each with its key and repository
 */
function refusalOf(key: string, declaration: DeclaredTrackers): string {
  const found = trackerFor(key, declaration);
  assert.equal(found.ok, false, `\`${key}\` is not declared, so it must be refused`);
  return found.ok ? "" : found.reason;
}

/** The message the claim throws when the row read is refused, or "" when the read succeeds. */
function refusalOfRowRead(): string {
  try {
    fetchLabels(1538, { repo: "a11ign/a11ign", declaration: PROJECT });
    return "";
  } catch (error) {
    return (error as Error).message;
  }
}

test("#1562 (1) a repository OWNER used as the key names the declared key of the one repository it owns", () => {
  const reason = refusalOf("acme", ONE_OWNER);
  assert.match(reason, /^no tracker with key `acme` is declared/, "the refusal still says what IS declared");
  assert.match(reason, /`acme` names a declared repository: `acme\/agent-org` \(`--tracker=agent-org`\)$/, reason);
  assert.doesNotMatch(reason, /names a declared repository: .*the empty key/, "the primary's repository is not the owner's, so it is not named");
});

test("#1562 (1b) an owner that owns two declared repositories names BOTH, and picks neither", () => {
  const reason = refusalOf("a11ign", PROJECT);
  assert.match(reason, /`a11ign` names a declared repository: `a11ign\/a11ign` \(the empty key, `--tracker=`\), and `a11ign\/agent-org` \(`--tracker=agent-org`\)$/, reason);
});

test("#1562 (2) a repository's `owner/repo` used as the key names exactly that tracker's key", () => {
  const reason = refusalOf("a11ign/agent-org", PROJECT);
  assert.match(reason, /`a11ign\/agent-org` names a declared repository: `a11ign\/agent-org` \(`--tracker=agent-org`\)$/, reason);
  assert.doesNotMatch(reason, /names a declared repository: .*the empty key/, "an exact owner/repo names one tracker, not the owner's others");
  const primary = refusalOf("a11ign/a11ign", PROJECT);
  assert.match(primary, /`a11ign\/a11ign` names a declared repository: `a11ign\/a11ign` \(the empty key, `--tracker=`\)$/, "the primary's owner/repo names the empty key");
});

test("#1562 (3) a repository NAME used as the key names the declared key of the repository it names", () => {
  const reason = refusalOf("nvda", NVDA);
  assert.match(reason, /`nvda` names a declared repository: `a11ign\/nvda` \(`--tracker=nvda-worker`\)$/, reason);
});

test("#1562 (4) a 404 on the row read says the number is not in THAT tracker and names the others, and keeps the cause on its first line", () => {
  refuseRead(Object.assign(new Error("Command failed: gh api repos/a11ign/a11ign/issues/1538\ngh: Not Found (HTTP 404)"), { status: 1, stderr: "gh: Not Found (HTTP 404)" }));
  assert.throws(() => fetchLabels(1538, { repo: "a11ign/a11ign", declaration: PROJECT }), (error: Error) => {
    const [first] = error.message.split("\n", 1);
    const hint = error.message.split("\n").find((line) => line.startsWith("#1538 "));
    assert.match(first, /^row-claim: could not read issue #1538 from a11ign\/a11ign -- refusing to guess whether it is claimed \(gh said: gh: Not Found \(HTTP 404\)\)\. Command failed: /, first);
    assert.match(hint ?? "", /^#1538 does not exist in a11ign\/a11ign, or this token cannot see it; the other declared trackers are `a11ign\/agent-org` \(`--tracker=agent-org`\)\./, error.message);
    return true;
  });
});

test("#1562 (4b) the 404 names no other tracker when none is declared besides this one", () => {
  refuseRead(Object.assign(new Error("Command failed: gh api\ngh: Not Found (HTTP 404)"), { status: 1, stderr: "gh: Not Found (HTTP 404)" }));
  assert.throws(() => fetchLabels(1538, { repo: "a11ign/a11ign", declaration: { tracker: [{ key: "", repo: "a11ign/a11ign" }] } }), /no other tracker is declared/);
});

test("#1562 (5) CONTROL: a rate-limited read is an outage, not a missing row, and is not hinted as one", () => {
  refuseRead(Object.assign(new Error("Command failed: gh api\ngh: API rate limit exceeded for user ID 328832207."), { status: 1, stderr: "gh: API rate limit exceeded for user ID 328832207." }));
  assert.throws(() => fetchLabels(1538, { repo: "a11ign/a11ign", declaration: PROJECT }), (error: Error) => {
    assert.match(error.message, /rate limit exceeded/);
    assert.doesNotMatch(error.message, /does not exist in|other declared trackers/, "a rate limit names no missing row");
    return true;
  });
});

test("#1562 (6) CONTROL: an undeclared key no declared repository matches gets no hint", () => {
  assert.doesNotMatch(refusalOf("nope", PROJECT), /names a declared repository/);
});

test("#1562 (7) the 404 stays claim-refused: GitHub answers 404 for a token that cannot see a repository too, so it is not a guard working", () => {
  const logPath = join(SCRATCH, "404.ledger");
  refuseRead(Object.assign(new Error("Command failed: gh api\ngh: Not Found (HTTP 404)"), { status: 1, stderr: "gh: Not Found (HTTP 404)" }));
  recordClaimRefusal(refusalOfRowRead(), { logPath, now: Date.UTC(2026, 9, 16, 9, 0) });
  const [kind] = readFileSync(logPath, "utf8").split("\t", 1);
  assert.equal(kind, CLAIM_REFUSED_KIND);
});
