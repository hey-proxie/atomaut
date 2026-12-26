// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the host file, the project declaration and git are all fakes or a temporary directory; nothing is spawned and no pull request is read (A11-292)
/**
 * The project and the host file are temporary copies, never a11ign's live files.
 * The primary has no declared clone, so a clone named `a11ign` is not its reviewer's checkout.
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ReviewCloneAnswer } from "./dotted-repository-review.types.ts";

const DOT_CLONE = "/repos/github";
const SCRATCH = mkdtempSync(join(tmpdir(), "dotted-repo-review-"));
after(() => rmSync(SCRATCH, { recursive: true, force: true }));
const PROJECT = join(SCRATCH, "project");
cpSync(fileURLToPath(new URL("../fixtures/keyed-repo-review/project", import.meta.url)), PROJECT, { recursive: true });
const DECLARATION = join(PROJECT, ".agent-org", "project.json");
const declaration = JSON.parse(readFileSync(DECLARATION, "utf8"));
declaration.code.push({ key: "github", repo: "a11ign/.github" });
writeFileSync(DECLARATION, JSON.stringify(declaration));
/** A host declaration `host-config.ts` accepts, with `clones` as given. */
const hostFile = (clones: Record<string, string>) => JSON.stringify({ schema: 1, home: SCRATCH, binDir: join(SCRATCH, "bin"), primary: "fixture", clones,
  projects: [{ id: "fixture", checkout: PROJECT }], gh: { workers: join(SCRATCH, "workers"), leads: join(SCRATCH, "leads"), leadsHeader: [], leadsWorkspaces: [] } });
const HOST_FILE = join(SCRATCH, "host.json");
writeFileSync(HOST_FILE, hostFile({ ".github": DOT_CLONE, "agent-org": "/repos/agent-org" }));
process.env.ATOMAUT_HOST = HOST_FILE;

const { cloneOfKey } = await import("../../claim-stall/stall-causes-and-claim-readings.ts");
const { noReviewCheckoutFor, prepareReviewCheckout, removeReviewCheckout, reviewCloneOf } = await import("../../wake/reviewer-tokens-and-checkouts.ts");
const { cloneOfDeclared } = await import("../../project/declared-clone.ts");
const { verifyCheckoutOf } = await import("../../specs/verify-stamp.ts");
const { reviewerInstance, reviewerSeat } = await import("../../review/review-attribution.ts");

const SESSION = "reviewer-github-6";
const HEAD = "abc12345deadbeefcafe000011112222";
/** A `git` that answers the commands a review checkout makes, and records each argv. */
function fakeGit() {
  const calls: string[][] = [];
  const trees = new Set<string>();
  const git = (_command: string, commandArguments: string[]) => {
    calls.push(commandArguments);
    const line = commandArguments.join(" ");
    if (line.includes("rev-parse --verify")) return `${HEAD}\n`;
    if (line.includes("worktree add")) { trees.add(commandArguments.at(-2) as string); return ""; }
    if (line.endsWith("rev-parse HEAD")) return `${HEAD}\n`;
    if (line.includes("worktree remove")) { trees.delete(commandArguments.at(-1) as string); return ""; }
    if (line.includes("update-ref -d") || line.includes(" fetch ")) return "";
    throw new Error(`unexpected git ${line}`);
  };
  return { calls, seams: { git, exists: (p: string) => trees.has(p), root: "/reviews-root", link: () => null } };
}
/** A reader of a host file whose `clones` are as given, and the project's declaration as the fixture holds it. */
const hostOf = (clones: Record<string, string>) => ({ path: "/h.json", read: (() => hostFile(clones)) as never });
const refusalOf = (answer: ReviewCloneAnswer) => ("refusal" in answer ? answer.refusal : undefined);
/**
 * The refusal text `reviewCloneOf` gives for a key and a host file, as a string.
 * @param clone the key the clone is looked up by
 * @param host the host file, as `hostOf` makes it
 */
const refusalFor = (clone: string, host: ReturnType<typeof hostOf>) => String(refusalOf(reviewCloneOf(clone, host)));
/** Whether a git call ran in {@link DOT_CLONE} and carries every one of `words`. */
const ranInDotClone = (...words: string[]) => (call: string[]) => call[1] === DOT_CLONE && words.every((word) => call.includes(word));

test("A11-292: the reviewer's seat for a pull request of .github carries the declared key, which the label reads back", () => {
  const label = reviewerSeat({ repoKey: "github", number: 6 });
  assert.equal(label, SESSION);
  assert.deepEqual(reviewerInstance(label), { key: "github", number: 6 });
});

test("A11-292: a reviewer of .github is checked out from clones[\".github\"]: the key finds the clone by the repository's name", () => {
  const git = fakeGit();
  const made = prepareReviewCheckout({ pr: 6, session: SESSION, ...git.seams });
  assert.deepEqual(made, { path: `/reviews-root/${SESSION}`, head: HEAD });
  const fetched = git.calls.find((commandArguments) => commandArguments.includes("fetch"));
  assert.deepEqual(fetched, ["-C", DOT_CLONE, "fetch", "--quiet", "origin", "+refs/pull/6/head:refs/review/github/pr-6"], "fetched from the clone the host lists under `.github`, into the key's ref");
  assert.ok(git.calls.some(ranInDotClone("worktree", "add")), "the worktree is added IN that clone");
  assert.equal(noReviewCheckoutFor(SESSION), null);
  assert.equal(removeReviewCheckout({ pr: 6, session: SESSION, key: "github", ...git.seams, record: () => {} }), null);
  assert.ok(git.calls.some(ranInDotClone("update-ref", "refs/review/github/pr-6")), "and taken down from the same clone");
});

test("A11-292: the key's own clone is asked first, so the hand-added alias `clones.github` still wins until it is removed", () => {
  assert.deepEqual(reviewCloneOf("github", hostOf({ ".github": DOT_CLONE, github: "/repos/alias" })), { clone: "/repos/alias" });
  assert.deepEqual(reviewCloneOf("github", hostOf({ github: "/repos/alias" })), { clone: "/repos/alias" });
});

test("A11-292: the name finds a clone only for the repository the key declares, and never the primary's or another declared repository's", () => {
  assert.match(refusalFor("", hostOf({ a11ign: "/repos/a11y-witness" })), /declares no absolute `clones.` path/);
  assert.match(refusalFor("nothing", hostOf({ ".github": DOT_CLONE })), /declares no absolute `clones.nothing` path$/);
  assert.match(refusalFor("github", hostOf({})), /declares no absolute `clones.github` path \(nor `clones..github`, the name of the declared repository\)$/);
  const undeclared = refusalOf(cloneOfKey("github", { ...hostOf({}), declared: () => [] }));
  assert.match(String(undeclared), /declares no absolute `clones.github` path$/, "with no declaration to read, the key alone is asked");
});

test("A11-292: a repository name that is another declared repository's key finds no clone", () => {
  const code = [{ key: "lib", repo: "a11ign/other" }, { key: "tools", repo: "a11ign/lib" }];
  assert.deepEqual(cloneOfDeclared({ lib: "/repos/other" }, "tools", code), { tried: ["tools"] }, "clones.lib is the checkout of the key `lib`, not of a11ign/lib");
  const primary = [{ key: "", repo: "a11ign/a11ign" }, { key: "x", repo: "other/a11ign" }, { key: "y", repo: "one/same" }, { key: "z", repo: "two/same" }];
  assert.deepEqual(cloneOfDeclared({ a11ign: "/repos/a11y-witness", same: "/repos/same" }, "x", primary), { tried: ["x"] }, "clones.a11ign is the primary's checkout");
  assert.deepEqual(cloneOfDeclared({ same: "/repos/same" }, "y", primary), { tried: ["y"] }, "two repositories of one name share no clone");
  assert.deepEqual(cloneOfDeclared({ lib: "/repos/other" }, "lib", code), { clone: "/repos/other" });
  assert.deepEqual(cloneOfDeclared({ ".github": DOT_CLONE }, "github", [{ key: "github", repo: "a11ign/.github" }]), { clone: DOT_CLONE });
  assert.deepEqual(cloneOfDeclared(undefined, "github", [{ key: "github", repo: "a11ign/.github" }]), { tried: ["github", ".github"] });
});

const githubCode = () => [{ key: "github", repo: "a11ign/.github" }];
test("A11-292: the verify stamps of a .github pull request are looked for in the same clone", () => {
  assert.equal(verifyCheckoutOf("github", () => ({ clones: { ".github": DOT_CLONE } }), githubCode), DOT_CLONE);
  assert.equal(verifyCheckoutOf("github", () => ({ clones: {} }), githubCode), undefined, "no clone is no checkout, never a guess");
  assert.equal(verifyCheckoutOf("agent-org", () => ({ clones: { "agent-org": "/repos/agent-org" } }), () => []), "/repos/agent-org", "a declaration that names nothing leaves the key's own clone found, as before");
});
