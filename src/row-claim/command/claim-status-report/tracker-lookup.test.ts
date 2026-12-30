/** Tests of `tracker-lookup.ts`. */
import assert from "node:assert/strict";
import { afterEach,test } from "node:test";

import { PROJECT } from "../../../packaging/row-claim-reads/row-claim-tracker-hint.test.support.ts";
import type { DeclaredTrackers } from "../../../packaging/row-claim-reads/row-claim-tracker-hint.types.ts";
import { forgetActivation } from "../../../plugins/active.ts";
import { trackerFor } from "../../../row-claim-program.ts";

afterEach(() => forgetActivation());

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

test("#1562 (6) CONTROL: an undeclared key no declared repository matches gets no hint", () => {
  assert.doesNotMatch(refusalOf("nope", PROJECT), /names a declared repository/);
});
