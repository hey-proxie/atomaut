// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- reads and writes temp directories and the fixture project; nothing here reaches `gh`, `herdr` or `git`
/**
 * A new identity goes live on one repository first and proves its effect there before it widens. The import of host-units-project.ts must come first: it names the fixture project the tool resolves at import.
 */
import "./packaging/host-units-project.ts";
import { test } from "node:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PROJECT_ROOT } from "./packaging/host-units-project.ts";
import { temporaryDirectory } from "./lib/temporary-fixture.ts";
import { parseHostConfig, HostConfigRefusal } from "./host/host-config.ts";
import { identityProofFile, identityProofs, recordIdentityProof, widenIdentity, isProof } from "./host-units/gh-wrapper-and-notes.ts";
import type { IdentityProofReading } from "./host-units/gh-wrapper-and-notes.ts";
import type { MalformedRefusalInput } from "./host-identity-canary.types.ts";
import assert from "node:assert/strict";

/** The repository's own host declaration, read as JSON when a test asks for it. */
const readHostFile = () => JSON.parse(readFileSync(join(PROJECT_ROOT, ".agent-org/host.json"), "utf8"));

const CANARY = "a11ign/agent-org";
const REVIEWER_BOT = "a11ign-ai-reviewer[bot]";
const AT = "2026-10-12T09:00:00Z";

/**
 * A `host.json` whose reviewer role is a new GitHub App, and whose other roles are user accounts (so only the reviewer is the new identity).
 *
 * @param root the scratch directory the host's bin directory is placed in
 */
const hostWithReviewerApp = (root: string) => parseHostConfig(JSON.stringify({
  ...readHostFile(),
  binDir: join(root, "bin"),
  github: { identity: { reviewer: { mode: "github-apps", appId: "id-reviewer", keyPath: "/scratch/reviewer.pem", slug: "a11ign-ai-reviewer" } } },
}), "scratch host.json");

/**
 * One reading as the proof file takes it: who approved, on which repository, which PR, the decision either side, and when.
 *
 * @param over the fields that replace the defaults
 */
const reading = (over: Partial<IdentityProofReading> = {}): IdentityProofReading => ({
  who: REVIEWER_BOT, repository: CANARY, pr: 1247, reviewDecisionBefore: "REVIEW_REQUIRED", reviewDecisionAfter: "APPROVED", at: AT, ...over,
});

/** The proof file for a host under `root`, with `readings` written as the reviewer's record (one write per reading, so the writer is the only path onto disk). */
const recorded = (root: string, readings: IdentityProofReading[] = []) => {
  const host = hostWithReviewerApp(root);
  const file = identityProofFile({ host, home: root, env: {} });
  for (const each of readings) recordIdentityProof("reviewer", each, { file });
  return { host, file };
};

test("#1247 NEGATIVE: a new github-apps identity with no proof reading stays on the canary repository and widening names the missing proof", () => {
  const root = temporaryDirectory("identity-canary-1247-none-");
  const { host, file } = recorded(root);
  assert.equal(existsSync(file), false, "nothing has been recorded, so the file does not exist");
  const decision = widenIdentity("reviewer", { host, canary: CANARY, file });
  assert.ok(!decision.widen);
  assert.equal(decision.scope, CANARY, "the identity is installed for the canary repository only");
  assert.match(decision.missing, /github\.identity\.reviewer stays on a11ign\/agent-org until a proof reading counts for it/);
  assert.match(decision.missing, /none is on record/);
});

test("#1247 NEGATIVE: a reading that ends at REVIEW_REQUIRED after the approval does not count, and says it did not move the PR", () => {
  const root = temporaryDirectory("identity-canary-1247-review-");
  const { host, file } = recorded(root, [reading({ reviewDecisionAfter: "REVIEW_REQUIRED" })]);
  const decision = widenIdentity("reviewer", { host, canary: CANARY, file });
  assert.ok(!decision.widen, "REVIEW_REQUIRED after the approval is not an effect");
  assert.match(decision.missing, /1 on record in .*, and none moved the PR from not-APPROVED to APPROVED by a11ign-ai-reviewer\[bot\] on a11ign\/agent-org/);
});

test("#1247 NEGATIVE: a reading that is not this role's approval on the canary does not count", () => {
  const identity = { appId: "id-reviewer", keyPath: "/scratch/reviewer.pem", slug: "a11ign-ai-reviewer" };
  assert.equal(isProof(reading({ reviewDecisionBefore: "APPROVED" }), { canary: CANARY, identity }), false);
  assert.equal(isProof(reading({ who: "a11ign-chairman" }), { canary: CANARY, identity }), false);
  assert.equal(isProof(reading({ who: "a11ign-ai-leads[bot]" }), { canary: CANARY, identity }), false);
  assert.equal(isProof(reading({ repository: "a11ign/other" }), { canary: CANARY, identity }), false);
  assert.equal(isProof(reading({ pr: 0 }), { canary: CANARY, identity }), false);
});

test("#1247 POSITIVE: with a reading that counts for that role, the identity widens", () => {
  const root = temporaryDirectory("identity-canary-1247-proof-");
  const { host, file } = recorded(root, [reading()]);
  assert.deepEqual(widenIdentity("reviewer", { host, canary: CANARY, file }), { widen: true });
});

test("#1247 POSITIVE: the reading counts for the role it was written for, and no other role widens on it", () => {
  const root = temporaryDirectory("identity-canary-1247-other-");
  const host = parseHostConfig(JSON.stringify({
    ...readHostFile(),
    binDir: join(root, "bin"),
    github: { identity: {
      reviewer: { mode: "github-apps", appId: "id-reviewer", keyPath: "/scratch/reviewer.pem", slug: "a11ign-ai-reviewer" },
      workers: { mode: "github-apps", appId: "id-workers", keyPath: "/scratch/workers.pem", slug: "a11ign-ai-workers-app" },
    } },
  }), "scratch host.json");
  const file = identityProofFile({ host, home: root, env: {} });
  recordIdentityProof("reviewer", reading(), { file });
  assert.deepEqual(widenIdentity("reviewer", { host, canary: CANARY, file }), { widen: true });
  const workers = widenIdentity("workers", { host, canary: CANARY, file });
  assert.ok(!workers.widen, "the reviewer's reading is not the workers' proof");
  assert.match(workers.missing, /github\.identity\.workers stays on/);
});

test("#1247 POSITIVE: a user-accounts role is not a new identity and widens with no proof", () => {
  const root = temporaryDirectory("identity-canary-1247-user-");
  const host = parseHostConfig(JSON.stringify({ ...readHostFile(),
    binDir: join(root, "bin") }), "scratch host.json");
  assert.deepEqual(widenIdentity("reviewer", { host, canary: CANARY, file: join(root, "none.json") }), { widen: true });
});

test("#1247 RECORD: a reading is written once; the same reading again is refused and the file keeps one entry", () => {
  const root = temporaryDirectory("identity-canary-1247-once-");
  const { file } = recorded(root, [reading()]);
  assert.throws(() => recordIdentityProof("reviewer", reading(), { file }), /already on record, and a proof is written once/);
  assert.equal(identityProofs(file)["reviewer"]?.length, 1);
});

/**
 * A scratch home with the reviewer's app configured, and its identity proof file recorded once.
 *
 * @param prefix the prefix of the scratch directory's name
 */
function recordedProof(prefix: string) {
  const root = temporaryDirectory(prefix);
  const host = hostWithReviewerApp(root);
  const file = identityProofFile({ host, home: root, env: {} });
  recordIdentityProof("reviewer", reading(), { file });
  return { host, file };
}

test("#1247 RECORD: a present proof file that does not parse is refused and is not overwritten", () => {
  const { host, file } = recordedProof("identity-canary-1247-garbled-");
  writeFileSync(file, "{ not json");
  assert.throws(() => recordIdentityProof("reviewer", reading({ pr: 1248 }), { file }), /does not parse as a map of role to readings/);
  assert.equal(readFileSync(file, "utf8"), "{ not json", "the unreadable record is left as it was");
  assert.throws(() => widenIdentity("reviewer", { host, canary: CANARY, file }), /does not parse/);
});

test("#1247 RECORD: a proof file whose role value or reading entry is malformed is refused by the gate and the writer, and is not overwritten", () => {
  const { host, file } = recordedProof("identity-canary-1247-shape-");
  const partial = JSON.stringify({ reviewer: [{ who: REVIEWER_BOT }] });
  for (const garbled of ['{"reviewer":{}}', '{"reviewer":"APPROVED"}', '{"reviewer":[null]}', partial, "[]", "null"]) assertMalformedRefused(garbled, { host, file });
});

function assertMalformedRefused(garbled: string, { host, file }: MalformedRefusalInput) {
  writeFileSync(file, garbled);
  assert.throws(() => widenIdentity("reviewer", { host, canary: CANARY, file }), HostConfigRefusal, `widening refuses ${garbled}`);
  assert.throws(() => recordIdentityProof("reviewer", reading(), { file }), HostConfigRefusal, `the writer refuses ${garbled}`);
  assert.equal(readFileSync(file, "utf8"), garbled, "the record is left as it was");
}
