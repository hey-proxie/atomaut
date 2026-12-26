// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- imports `work-gate.ts` and `wake.ts`, whose default readers spawn `gh`; the gate's executor is an injected `run` that answers the open list under the arguments the fake code host builds for it, every per-tick read is a stub, and `git` and `herdr` are fakes, so nothing is spawned (#2969)
/**
 * The readers take the project from `$ATOMAUT_HOST` at import, so the host file is set first and the tool is imported after it, dynamically.
 * The project is a recorded copy, so a11ign's own declaration cannot change this file's verdict.
 * That every repository the organisation has is declared or exempt is a11ign's invariant, not this tool's, so no test here reads GitHub's repository list.
 * A declared key the host gives no clone is refused by name, never answered with the primary's checkout.
 * The install is stubbed to fail, so no registry is reached.
 * A 404 for an undeclared package is transitive, and a 404 with another failure is not "only unpublished".
 */
import { test, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { startedPanes } from "../started-programs/started-pane.ts";
import type { CheckoutNote, CloneAnswer, HostFileReader, InstallRequest, InstallStep, KeyedLinkRequest, RefusalAnswer, ScopeOrder } from "./keyed-repository-review.test.types.ts";

/** The clone the host file names, which `reviewCloneOf` reads back. */
const CLONE = "/home/agent/repos/agent-org";

const SCRATCH = mkdtempSync(join(tmpdir(), "keyed-repo-review-"));
after(() => rmSync(SCRATCH, { recursive: true, force: true }));
/** The fixture declares one keyed repository, so a second one would fail the test that nothing else is declared. */
const PROJECT = join(SCRATCH, "project");
cpSync(fileURLToPath(new URL("../fixtures/keyed-repo-review/project", import.meta.url)), PROJECT, { recursive: true });
/** The host file the reviewer's environment points at, since a keyed checkout declares no project of its own (agent-org#1378). */
const HOST_FILE = join(SCRATCH, "host.json");
writeFileSync(HOST_FILE, JSON.stringify({ schema: 1, home: SCRATCH, binDir: join(SCRATCH, "bin"), primary: "fixture", clones: { "agent-org": CLONE },
  projects: [{ id: "fixture", checkout: PROJECT }],
  gh: { workers: join(SCRATCH, "workers"), leads: join(SCRATCH, "leads"), leadsHeader: [], leadsWorkspaces: [] } }));
process.env.ATOMAUT_HOST = HOST_FILE;

const { homeProjectDeclaration } = await import("../../project/project-config.ts");
const { scopesOf } = await import("../../work-gate/vocabulary.ts");
const { readLanes, scopeTick } = await import("../../work-gate/tick/tick-decisions-and-flags.ts");
const { ownerOfPr } = await import("../../work-gate/pr-orders/pr-gate-readings.ts");
const { lookupOpenPrFiles } = await import("../../row-claim/file-overlap-rule.ts");
const { deliver } = await import("../../wake/fyi-queue.ts");
const { noReviewCheckoutFor, prepareReviewCheckout, removeReviewCheckout, reviewCloneOf, linkKeyedDependencies, withReviewCheckout, repointedForReviewer, REPO_ROOT } = await import("../../wake/reviewer-tokens-and-checkouts.ts");
const { reviewerEnvironment } = await import("../../wake/pull-request-spawn-orders.ts");
const { forgetActivation, substituteCodeHost } = await import("../../plugins/active.ts");
const { createFakeCodeHost } = await import("../../plugins/fakes/code-host.ts");

afterEach(() => forgetActivation());

const SESSION = "reviewer-agent-org-6";
/**
 * The refusal of a `{ clone } | { refusal }` answer, or `undefined` when it was a clone.
 * @param answer the clone the host names, or the refusal it gives instead
 */
const refusalOf = (answer: CloneAnswer | RefusalAnswer) => ("refusal" in answer ? answer.refusal : undefined);
/**
 * What `reviewCloneOf` refuses for `key` when the host file reads as `read`, as text.
 * @param key the key the reviewer runs under
 * @param read what the host file reads as
 */
const refusalWhenHostReads = (key: string, read: HostFileReader) => String(refusalOf(reviewCloneOf(key, { path: "/h.json", read: read as never })));
/** A host declaration `host-config.ts` accepts, with `extra` laid over it: `reviewCloneOf` reads through that reader (#2991), so a bare `{ clones }` is no host file. */
const hostFile = (extra: Record<string, unknown>) => JSON.stringify({ schema: 1, home: "/h", binDir: "/h/bin", primary: "p",
  projects: [{ id: "p", checkout: "/h/p" }], gh: { workers: "/h/w", leads: "/h/l", leadsHeader: [], leadsWorkspaces: [] }, ...extra });

test("(1) the declaration reads `agent-org` as a CODE scope with no tracker of its own, and the primary stays first", () => {
  const scopes = scopesOf([homeProjectDeclaration()]);
  assert.equal(scopes[0].key, "", "the primary is first");
  const keyed = scopes.find((s) => s.key === "agent-org");
  assert.deepEqual(keyed, { key: "agent-org", code: { repo: "a11ign/agent-org" }, tracker: null });
  assert.deepEqual(scopes.slice(1).map((s) => s.key), ["agent-org"], "and nothing else is declared");
});

const GREEN = [{ name: "ci", status: "COMPLETED", conclusion: "SUCCESS" }];
const HEAD = "abc12345deadbeefcafe000011112222";
/** #1311: the pull requests here are the project's own and by a declared lead, so they are INSIDE: the identities are this file's, not the host's. */
const DECLARED = { exact: ["a11ign-ai-leads"], pattern: [] };
/**
 * A ready (not draft), green, unreviewed pull request, as `gh pr list` returns it.
 * @param number the pull request's number
 */
const readyPr = (number: number) => ({ number, isDraft: false, headRefOid: HEAD, statusCheckRollup: GREEN, isCrossRepository: false, author: { login: "a11ign-ai-leads" },
  comments: [], labels: [], reviews: [], reviewRequests: [] });
/** A fake of the per-tick reads, deliberately partial: the real ones return more fields than these tests read. */
type Readings = NonNullable<NonNullable<Parameters<typeof scopeTick>[1]>["readings"]>;
const NO_READINGS = { code: (prs: unknown[]) => ({ prs, required: null, baseTip: null, unarmed: null }),
  tracker: () => ({ claimedComments: [], epics: [], closedRows: [], closings: null }) } as unknown as Readings;

/**
 * One scope's orders, made the way `main` makes them: the lanes through `readLanes`, then `scopeTick`. The gate's executor (`run`) answers the open
 * list and nothing else, under the arguments the code host builds for it (the fake's are a stand-in line), and records the repository each read was aimed at.
 * @param prs the open pull requests the executor answers the open list with
 */
function ordersOf(prs: unknown[]) {
  substituteCodeHost(createFakeCodeHost());
  const scope = scopesOf([homeProjectDeclaration()]).find((s) => s.key === "agent-org")!;
  const aimedAt: (string | undefined)[] = [];
  const run = (arguments_: string[], repository?: string) => {
    aimedAt.push(repository);
    if (arguments_[0] === "fake-open-pull-list") return JSON.stringify(prs);
    throw new Error(`the fake code host acts on its own state: no gh is run for ${arguments_.join(" ")}`);
  };
  const orders = scopeTick(scope, { drain: false, read: readLanes(scope, run), readings: NO_READINGS, identities: DECLARED }).orders as ScopeOrder[];
  return { orders, aimedAt };
}

test("(2) a ready, green, unreviewed pull request in the `agent-org` scope yields a reviewer order to `reviewer-agent-org-<n>`", () => {
  const { orders, aimedAt } = ordersOf([readyPr(6), readyPr(3)]);
  assert.ok(aimedAt.length > 0 && aimedAt.every((repository) => repository === "a11ign/agent-org"), `every read is aimed at the keyed repository: ${aimedAt}`);
  const reviewer = orders.filter((o) => o.cause === "draft-awaiting-verdict");
  assert.equal(reviewer.length, 2, "one per pull request");
  assert.deepEqual(reviewer.map((o) => o.session).toSorted((a, b) => (a < b ? -1 : Number(a > b))), ["reviewer-agent-org-3", "reviewer-agent-org-6"]);
  assert.equal(reviewer.find((o) => o.session === SESSION)!.causeKey, `${SESSION}/draft-awaiting-verdict/pr-agent-org#6/abc12345`);
  assert.match(reviewer[0].prompt, /REPOSITORY `agent-org` \(code `a11ign\/agent-org`\)/, "and the prompt says which repository a bare number belongs to");
});

test("(2) `noReviewCheckoutFor` is `null` for a declared key whose clone the host names, and refuses every other keyed instance by name", () => {
  assert.equal(noReviewCheckoutFor(SESSION), null);
  assert.deepEqual(reviewCloneOf("agent-org"), { clone: CLONE }, "the host declares the clone this test names");
  assert.equal(noReviewCheckoutFor("reviewer-7"), null, "the primary's instance still gets one");
  assert.match(String(noReviewCheckoutFor("reviewer-other-7")), /no review checkout for "reviewer-other-7": the project declares no code repository for key `other`.*WRONG repository's pull request/);
  assert.match(refusalWhenHostReads("agent-org", () => hostFile({ clones: {} })), /declares no absolute `clones.agent-org` path/);
  assert.match(refusalWhenHostReads("agent-org", () => { throw new Error("ENOENT"); }), /cannot be read as the host declaration/);
  assert.match(refusalWhenHostReads("agent-org", () => hostFile({ clones: { "agent-org": "relative/path" } })), /cannot be read as the host declaration .*`clones.agent-org` it must be an absolute path/);
  assert.match(refusalWhenHostReads("constructor", () => hostFile({ clones: {} })), /declares no absolute `clones.constructor` path/,
    "an inherited property is not a declared clone");
});

test("(2) the checkout is fetched from the DECLARED CLONE into a keyed ref, never from `origin` of the primary", () => {
  const git = fakeGit();
  const made = prepareReviewCheckout({ pr: 6, session: SESSION, ...git.seams });
  assert.deepEqual(made, { path: `/reviews-root/${SESSION}`, head: HEAD });
  const fetched = git.calls.find((arguments_) => arguments_.includes("fetch"))!;
  assert.deepEqual(fetched, ["-C", CLONE, "fetch", "--quiet", "origin", "+refs/pull/6/head:refs/review/agent-org/pr-6"]);
  assert.ok(git.calls.some((arguments_) => arguments_.includes("worktree") && arguments_[1] === CLONE), "the worktree is added IN the clone");
  assert.equal(git.calls.filter((arguments_) => arguments_[1] === REPO_ROOT).length, 0, "and the primary's checkout is never asked");
  const removed = removeReviewCheckout({ pr: 6, session: SESSION, key: "agent-org", ...git.seams, record: () => {} });
  assert.equal(removed, null);
  assert.ok(git.calls.some((arguments_) => arguments_[1] === CLONE && arguments_.includes("remove")), "the worktree is removed from the clone");
  assert.ok(git.calls.some((arguments_) => arguments_[1] === CLONE && arguments_.includes("update-ref") && arguments_.includes("refs/review/agent-org/pr-6")));
  const none = fakeGit();
  assert.match(String((prepareReviewCheckout({ pr: 6, session: "reviewer-other-6", ...none.seams }) as RefusalAnswer).refusal), /no review checkout/);
  assert.deepEqual(none.calls, [], "nothing is fetched for the wrong repository");
});

function assertNothingToLink(files: Parameters<typeof keyedFs>[0]) {
  const { fs, made } = keyedFs(files, []);
  assert.equal(linkKeyedDependencies({ path: "/t", repoRoot: "/c", fs }), null);
  assert.deepEqual(made, [], "nothing to link");
}

/**
 * The filesystem `linkKeyedDependencies` reads, as a map of file contents and a list of directories; `made` records every symlink.
 * @param files the contents of each file, by path
 * @param directories the directories that exist
 */
function keyedFs(files: Record<string, string>, directories: string[]) {
  const made: string[] = [];
  const entriesOf = (directory: string) => directories.filter((d) => d.startsWith(`${directory}/`) && !d.slice(directory.length + 1).includes("/")).map((d) => d.slice(directory.length + 1));
  const fs = { existsSync: (p: string) => Object.hasOwn(files, p) || directories.includes(p), readFileSync: (p: string) => files[p], mkdirSync: () => undefined,
    readdirSync: (p: string) => entriesOf(p), lstatSync: () => undefined, readlinkSync: () => "",
    symlinkSync: (target: string, link: string) => { made.push(`${link} -> ${target}`); }, rmSync: () => undefined };
  return { fs: fs as never, made };
}
const manifest = (extra: Record<string, unknown>) => ({ "/t/package.json": JSON.stringify({ name: "agent-org", ...extra }) });
/**
 * The same, with the CLONE holding a manifest too: `pnpm install --no-lockfile` is the remedy only where the clone has one to read.
 * @param extra the fields laid over the tree's manifest
 */
const withCloneManifest = (extra: Record<string, unknown>) => ({ ...manifest(extra), "/c/package.json": "{}" });
const CI_PINS = { tsx: "^4.22.4", yaml: "^2.9.0", typescript: "^6.0.3" };

test("(2) a keyed tree links no `packages/`: a clone with every declared dependency is linked plainly, as before", () => {
  const { fs, made } = keyedFs(manifest({ devDependencies: CI_PINS }), ["/c/node_modules", "/c/node_modules/tsx", "/c/node_modules/yaml",
    "/c/node_modules/typescript", "/c/node_modules/.cache", "/c/node_modules/.bin"]);
  assert.equal(linkKeyedDependencies({ path: "/t", repoRoot: "/c", fs }), null);
  assert.deepEqual(made, ["/t/node_modules/tsx -> /c/node_modules/tsx", "/t/node_modules/yaml -> /c/node_modules/yaml",
    "/t/node_modules/typescript -> /c/node_modules/typescript", "/t/node_modules/.bin -> /c/node_modules/.bin"], "`.cache` is skipped, as it is for the primary");
});

test("(2) a repository that declares nothing still yields a tree: no `node_modules` and no manifest, or a manifest with only peers, need nothing", () => {
  for (const files of [{}, manifest({}), manifest({ peerDependencies: { typescript: "^6.0.3" } })]) assertNothingToLink(files);
  const { fs } = keyedFs(manifest({ dependencies: { yaml: "^2.9.0" } }), []);
  assert.match(String(linkKeyedDependencies({ path: "/t", repoRoot: "/c", fs })), /yaml/);
});

test("(2) a declared dependency missing from the clone's `node_modules` is a REFUSAL naming it and the command that supplies it, not `null`", () => {
  const partial = keyedFs(withCloneManifest({ devDependencies: CI_PINS }), ["/c/node_modules", "/c/node_modules/typescript"]);
  const reason = String(linkKeyedDependencies({ path: "/t", repoRoot: "/c", fs: partial.fs }));
  assert.match(reason, /`tsx` and `yaml`/, "names what is missing");
  assert.doesNotMatch(reason, /`typescript`/, "and only what is missing");
  assert.match(reason, /cd \/c && pnpm install --no-lockfile/, "and the command: pnpm, reading the versions the manifest declares, writing no lockfile into a shared clone");
  assert.doesNotMatch(reason, /\bnpm\b/, "and no npm spelling of it (#2896)");
  assert.deepEqual(partial.made, [], "nothing is linked into a tree that cannot run");
  const none = keyedFs(withCloneManifest({ devDependencies: CI_PINS }), []);
  assert.match(String(linkKeyedDependencies({ path: "/t", repoRoot: "/c", fs: none.fs })), /`tsx`, `yaml` and `typescript`/);
  const scoped = keyedFs(withCloneManifest({ dependencies: { "@a/b": "^1.0.0" } }), ["/c/node_modules", "/c/node_modules/@a"]);
  assert.match(String(linkKeyedDependencies({ path: "/t", repoRoot: "/c", fs: scoped.fs })), /`@a\/b`/);
  const broken = keyedFs({ "/t/package.json": "{ not json" }, ["/c/node_modules"]);
  assert.match(String(linkKeyedDependencies({ path: "/t", repoRoot: "/c", fs: broken.fs })), /\/t\/package\.json cannot be read as a manifest/);
});

/**
 * Links a tree whose install always fails, as a registry that cannot be reached would.
 * @param request the tree to link, and the clone it links from
 */
const linkWithFailingInstall = (request: KeyedLinkRequest) => linkKeyedDependencies({ ...request, install: () => { throw new Error("registry unreachable"); } });

function assertNoTreeWhenCloneLacksDependency(directory: string) {
  const clone = join(directory, "clone");
  mkdirSync(join(clone, "node_modules", "yaml"), { recursive: true });
  const base = fakeGit();
  const git = (command: string, arguments_: string[]) => {
    if (arguments_.join(" ").includes("worktree add")) {
      mkdirSync((arguments_.at(-2) ?? ""), { recursive: true });
      writeFileSync(join((arguments_.at(-2) ?? ""), "package.json"), JSON.stringify({ devDependencies: { yaml: "^2.9.0", tsx: "^4.22.4" } }));
    }
    return base.seams.git(command, arguments_);
  };
  const refused = prepareReviewCheckout({ pr: 6, session: SESSION, ...base.seams, git, root: join(directory, "reviews"), repoRoot: clone, link: linkWithFailingInstall });
  assert.match(String((refused as RefusalAnswer).refusal), /no review dependencies for PR #6 .*`tsx`/);
  mkdirSync(join(clone, "node_modules", "tsx"));
  base.trees.clear();
  const made = prepareReviewCheckout({ pr: 6, session: SESSION, ...base.seams, git, root: join(directory, "reviews"), repoRoot: clone, link: undefined });
  assert.deepEqual(made, { path: join(directory, "reviews", SESSION), head: HEAD });
}

test("(2) `prepareReviewCheckout` hands a keyed reviewer no tree when the clone lacks a dependency the pull request's head declares", () => {
  const directory = mkdtempSync(join(tmpdir(), "keyed-deps-"));
  try {
    assertNoTreeWhenCloneLacksDependency(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

/**
 * pnpm's answer for an unpublished direct dependency: the verdict is on STDOUT and stderr is empty. A declared package no registry holds can never install, so the review starts without it.
 */
const PNPM_404 = Object.assign(new Error("Command failed: pnpm install --no-lockfile --ignore-scripts"), { stderr: "", stdout:
  " ERR_PNPM_FETCH_404  GET https://registry.npmjs.org/@a11ign%2Fcontrol: Not Found - 404\n\nThis error happened while installing a direct dependency of /t\n\n"
  + "@a11ign/control is not in the npm registry, or you have no permission to fetch it.\n\nNo authorization header was set for the request.\n" });

/** A keyed review of #6 whose head declares `@a11ign/control` and `yaml`, the clone holding `yaml`, with `install` as the tree's install. */
function reviewWithInstall(install: InstallStep) {
  const directory = mkdtempSync(join(tmpdir(), "keyed-404-"));
  try {
    return reviewInto(directory, install);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function reviewInto(directory: string, install: InstallStep) {
  const clone = join(directory, "clone");
  mkdirSync(join(clone, "node_modules", "yaml"), { recursive: true });
  const base = fakeGit();
  const git = (command: string, arguments_: string[]) => {
    if (arguments_.join(" ").includes("worktree add")) {
      mkdirSync((arguments_.at(-2) ?? ""), { recursive: true });
      writeFileSync(join((arguments_.at(-2) ?? ""), "package.json"), JSON.stringify({ dependencies: { "@a11ign/control": "0.1.0", yaml: "^2.9.0" } }));
    }
    return base.seams.git(command, arguments_);
  };
  const link = (request: KeyedLinkRequest) => linkKeyedDependencies({ ...request, install });
  const root = join(directory, "reviews");
  const checkout = prepareReviewCheckout({ pr: 6, session: SESSION, ...base.seams, git, root, repoRoot: clone, link });
  const linkedYaml = existsSync(join(root, SESSION, "node_modules", "yaml"));
  return { checkout, linkedYaml, root };
}

/** A `git` that records every call, and answers as a repository whose pull request 6 is at `HEAD`. */
function fakeGit() {
  const calls: string[][] = [];
  const trees = new Set<string>();
  const git = (_command: string, arguments_: string[]) => {
    calls.push(arguments_);
    const line = arguments_.join(" ");
    if (line.includes(" fetch ")) return "";
    if (line.includes("rev-parse --verify")) return `${HEAD}\n`;
    if (line.includes("worktree add")) { trees.add((arguments_.at(-2) ?? "")); return ""; }
    if (line.endsWith("rev-parse HEAD")) return `${HEAD}\n`;
    if (line.includes("worktree remove")) { trees.delete((arguments_.at(-1) ?? "")); return ""; }
    if (line.includes("update-ref -d")) return "";
    throw new Error(`unexpected git ${line}`);
  };
  return { calls, trees, seams: { git, exists: (p: string) => trees.has(p), root: "/reviews-root", link: () => null } };
}

test("#4321 (positive) an install that 404s on a declared package STARTS the reviewer, with the line that says to judge from `checks`", () => {
  const { checkout, linkedYaml } = reviewWithInstall(() => { throw PNPM_404; });
  assert.ok(!("refusal" in checkout), `a refusal here is the defect: ${JSON.stringify(checkout)}`);
  const { note } = checkout as CheckoutNote;
  assert.match(note, /`@a11ign\/control` is declared .* not published/);
  assert.doesNotMatch(note, /`yaml`/, "and only what the registry answered 404 for");
  assert.match(note, /judge the Acceptance from the repository's `checks` run on the pull request's head/);
  assert.match(note, /SAY SO in the verdict/);
  assert.ok(linkedYaml, "what the clone has is still linked");
  const order = withReviewCheckout({ session: SESSION, prompt: "p" }, checkout as never, 6).prompt;
  assert.match(order, /Dependencies were NOT installed in this checkout/);
  assert.doesNotMatch(order, /Acceptance runs there as written/);
});

/**
 * A failing install whose pnpm verdict is on standard output, as `pnpm install` prints it.
 * @param stdout what the failing install printed
 */
const withOutput = (stdout: string) => () => { throw Object.assign(new Error("Command failed: pnpm install"), { stderr: "", stdout }); };

test("#4321 (negative) an install that fails any OTHER way still REFUSES, however the failure is spelled", () => {
  const refusals = [
    withOutput(" ERR_PNPM_FETCH_ERROR  GET https://registry.npmjs.org/yaml: request to registry.npmjs.org failed, reason: getaddrinfo ENOTFOUND"),
    withOutput(" ERR_PNPM_OUTDATED_LOCKFILE  Cannot install with \"frozen-lockfile\""),
    withOutput(" ERR_PNPM_NO_MATCHING_VERSION  No matching version found for @a11ign/control@0.1.0"),
    withOutput(" ERR_PNPM_FETCH_404  GET https://registry.npmjs.org/left-pad: Not Found - 404\n\nleft-pad is not in the npm registry"),
    withOutput(`${PNPM_404.stdout} ERR_PNPM_FETCH_ERROR  GET https://registry.npmjs.org/yaml: socket hang up`),
    () => { throw new Error("registry unreachable"); },
  ];
  for (const install of refusals) {
    const { checkout } = reviewWithInstall(install);
    assert.match(String((checkout as Partial<RefusalAnswer>).refusal), /no review dependencies for PR #6 .*`@a11ign\/control`/);
  }
});

test("#4321 (control) an install that SUCCEEDS is unchanged: a tree with no note and the sentence that the Acceptance runs there", () => {
  const install = ({ cwd }: InstallRequest) => { for (const name of ["@a11ign/control", "yaml"]) mkdirSync(join(cwd, "node_modules", name), { recursive: true }); };
  const { checkout: made, root } = reviewWithInstall(install);
  assert.deepEqual(made, { path: join(root, SESSION), head: HEAD }, "no `note` key at all");
  const order = withReviewCheckout({ session: SESSION, prompt: "p" }, made as never, 6).prompt;
  assert.match(order, /Acceptance runs there as written/);
  assert.doesNotMatch(order, /NOT installed/);
});

test("#2991: a live KEYED reviewer is re-pointed to the pull request's current head, from the clone into the keyed ref", () => {
  const git = fakeGit();
  const { prompt } = repointedForReviewer({ session: SESSION, prompt: "Pushed a fix." }, git.seams);
  const fetched = git.calls.find((arguments_) => arguments_.includes("fetch"));
  assert.deepEqual(fetched, ["-C", CLONE, "fetch", "--quiet", "origin", "+refs/pull/6/head:refs/review/agent-org/pr-6"]);
  assert.match(prompt, /^Pushed a fix\./);
  assert.match(prompt, new RegExp(`Your checkout of #6, \`/reviews-root/${SESSION}\`, has just been re-pointed to the pull request's current head \`${HEAD.slice(0, 8)}\``));
  assert.equal(git.calls.filter((arguments_) => arguments_[1] === REPO_ROOT).length, 0, "the primary's checkout is never asked");
});

test("#2991: an UNDECLARED key is returned unchanged and nothing is fetched", () => {
  const none = fakeGit();
  assert.deepEqual(repointedForReviewer({ session: "reviewer-other-6", prompt: "p" }, none.seams), { prompt: "p" });
  assert.deepEqual(none.calls, [], "nothing is fetched for the wrong repository");
});

test("(3) the keyed reviewer's order and environment carry `GH_REPO=a11ign/agent-org`, the primary's carry none", () => {
  const checkout = { path: `/reviews-root/${SESSION}`, head: HEAD };
  const keyed = withReviewCheckout({ session: SESSION, prompt: "p" }, checkout, 6).prompt;
  assert.match(keyed, /`GH_REPO=a11ign\/agent-org A11Y_REVIEWER_SESSION=reviewer-agent-org-6 \$HOME\/reviewer\/bin\/pr-review-verdict <n> <convinced\|not-convinced> <file>`/);
  assert.match(keyed, /every `gh` call and the door itself need `GH_REPO=a11ign\/agent-org`/);
  assert.equal(reviewerEnvironment(SESSION).GH_REPO, "a11ign/agent-org");
  assert.equal(reviewerEnvironment(SESSION, { GH_REPO: "x/y" }).GH_REPO, "x/y", "an override still wins, key by key");
  assert.equal("GH_REPO" in reviewerEnvironment("reviewer-6"), false);
  assert.equal(reviewerEnvironment(SESSION).ATOMAUT_HOST, HOST_FILE, "the file the gate resolved, the recorded host here");
  assert.equal("ATOMAUT_HOST" in reviewerEnvironment("reviewer-6"), false, "NEGATIVE CONTROL: the primary's checkout declares its own project");
  assert.doesNotMatch(withReviewCheckout({ session: "reviewer-6", prompt: "p" }, { path: "/reviews-root/reviewer-6", head: HEAD }, 6).prompt, /GH_REPO/);
});

test("(3) end to end: `deliver` makes the keyed tree from the clone, starts the pane with `GH_REPO`, and types the door line", () => {
  const git = fakeGit();
  const sent: string[][] = [];
  const pane = startedPanes();
  const registered: string[] = [];
  const order = ordersOf([readyPr(6)]).orders.find((o) => o.session === SESSION)!;
  const out = deliver([order], { agents: [], roster: [] }, { run: (arguments_) => { sent.push(arguments_); return pane(arguments_) ?? JSON.stringify({ result: { root_pane: { pane_id: "wB:p1" },
    workspace: { workspace_id: "wB" } } }); }, checkout: git.seams, reviewerEnv: {}, registerReviewer: (s) => { registered.push(s); } });
  assert.deepEqual(out.refused, []);
  assert.deepEqual(registered, [SESSION], "POSITIVE CONTROL: an instance was started");
  assert.deepEqual(git.calls.find((arguments_) => arguments_.includes("fetch")), ["-C", CLONE, "fetch", "--quiet", "origin", "+refs/pull/6/head:refs/review/agent-org/pr-6"]);
  assert.ok(sent.some((arguments_) => arguments_.join(" ").includes("GH_REPO=a11ign/agent-org A11Y_REVIEWER_SESSION=reviewer-agent-org-6 $HOME/reviewer/bin/pr-review-verdict")),
    "the order that was typed names the door with the repository");
});

test("the primary's instance is byte-identical to before: seat, fetch root, ref, prompt and environment", () => {
  const scopes = scopesOf([homeProjectDeclaration()]);
  assert.deepEqual(scopes[0], { key: "", code: { repo: "a11ign/a11ign" }, tracker: { repo: "a11ign/a11ign" } });
  const git = fakeGit();
  prepareReviewCheckout({ pr: 6, session: "reviewer-6", ...git.seams });
  assert.deepEqual(git.calls.find((arguments_) => arguments_.includes("fetch")), ["-C", REPO_ROOT, "fetch", "--quiet", "origin", "+refs/pull/6/head:refs/review/pr-6"]);
  const prompt = withReviewCheckout({ session: "reviewer-6", prompt: "p" }, { path: "/r/reviewer-6", head: HEAD }, 6).prompt;
  assert.ok(prompt.endsWith("post the verdict as `A11Y_REVIEWER_SESSION=reviewer-6 $HOME/reviewer/bin/pr-review-verdict <n> <convinced|not-convinced> <file>` "
    + "and the verdict line's `by` names you."), "the door line is the one it always was, with nothing after it");
  assert.deepEqual(Object.keys(reviewerEnvironment("reviewer-6")).toSorted((a, b) => (a < b ? -1 : Number(a > b))),
    ["A11Y_APP_TOKEN_DIR", "A11Y_REVIEWER_SESSION", "ATOMAUT_GH_ROLE", "GH_CONFIG_DIR", "npm_config_cache"]);
});

test("(4) a keyed pull request with no `session:` label and no row falls to `ceo`, never to nobody", () => {
  const unowned = { ...readyPr(6), repoKey: "agent-org", repo: "a11ign/agent-org" };
  assert.deepEqual(ownerOfPr(unowned), { session: "ceo", source: "ceo" });
  assert.deepEqual(ownerOfPr({ ...unowned, labels: [{ name: "session:worker-9" }] }), { session: "worker-9", source: "label" }, "POSITIVE CONTROL: a label still wins");
});

test("a consequence of declaring it: a claim's file-overlap lookup reads the open pull requests of BOTH declared repositories (#2617)", () => {
  const host = createFakeCodeHost();
  substituteCodeHost(host);
  assert.deepEqual(lookupOpenPrFiles({ log: () => {} }), []);
  const asked = host.rowsWorld.calls.filter((call) => call.startsWith("openPullsWithFilesOf ")).map((call) => call.slice("openPullsWithFilesOf ".length));
  const declared = scopesOf([homeProjectDeclaration()]).flatMap((scope) => (scope.code ? [scope.code.repo] : []));
  assert.deepEqual(asked.slice(0, 2), ["a11ign/a11ign", "a11ign/agent-org"], "the primary's first, then `agent-org`'s: one call each");
  assert.deepEqual(asked, declared, "and every declared code repository after them, once, in declaration order");
});

function assertDanglingLinksClearedFirst({ clone, tree, install }: ReturnType<typeof pruneFixture>) {
  assert.equal(linkKeyedDependencies({ path: tree, repoRoot: clone, install }), null);
  assert.ok(existsSync(join(tree, "node_modules", "@scope", "pkg")), "the install ran and laid what the clone lacks");
  assert.ok(lstatSync(join(tree, "node_modules", "@scope")).isDirectory(), "into a directory of the tree's own, not through a link");
  assert.equal(lstatSync(join(tree, "node_modules", "tsx"), { throwIfNoEntry: false }), undefined, "a dangling link the install did not need is gone too");
  assert.ok(!existsSync(join(clone, "node_modules", "@scope")), "and the clone was never written");
}

function assertOnlyDanglingLinksRemoved({ clone, tree, install }: ReturnType<typeof pruneFixture>) {
  linkKeyedDependencies({ path: tree, repoRoot: clone, install });
  const yaml = join(tree, "node_modules", "yaml");
  assert.ok(lstatSync(yaml).isSymbolicLink() && existsSync(yaml), "a link that resolves is kept, still a link");
  assert.ok(lstatSync(join(tree, "node_modules", "own")).isDirectory(), "a directory the tree owns is kept");
  assert.deepEqual(readdirSync(join(tree, "node_modules")).toSorted((a, b) => (a < b ? -1 : Number(a > b))), ["@scope", "own", "yaml"]);
}

/**
 * #808: a tree laid before the clone was pruned of its devDependencies holds links that no longer resolve, and pnpm `mkdir`s through one. The install
 * here needs its parent to be a directory, as pnpm does, so a surviving dangling `@scope` link fails it exactly as the real one did.
 * `yaml` still resolves, since the clone is `--prod`; `@scope` and `tsx` dangle, being devDependencies the prune removed.
 */
function pruneFixture() {
  const root = mkdtempSync(join(tmpdir(), "keyed-dangling-"));
  const clone = join(root, "clone");
  const tree = join(root, "tree");
  mkdirSync(join(clone, "node_modules", "yaml"), { recursive: true });
  mkdirSync(join(tree, "node_modules"), { recursive: true });
  writeFileSync(join(tree, "package.json"), JSON.stringify({ devDependencies: { "@scope/pkg": "1.0.0", yaml: "^2.9.0" } }));
  symlinkSync(join(clone, "node_modules", "yaml"), join(tree, "node_modules", "yaml"));
  symlinkSync(join(clone, "node_modules", "@scope"), join(tree, "node_modules", "@scope"));
  symlinkSync(join(clone, "node_modules", "tsx"), join(tree, "node_modules", "tsx"));
  mkdirSync(join(tree, "node_modules", "own"));
  const install = ({ cwd }: InstallRequest) => {
    const scope = join(cwd, "node_modules", "@scope");
    if (lstatSync(scope, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error(`ENOENT: no such file or directory, mkdir '${scope}'`);
    mkdirSync(join(scope, "pkg"), { recursive: true });
  };
  return { root, clone, tree, install };
}

test("#808 (positive) a tree whose links dangle after a prune is installed into: the dangling links are cleared first", () => {
  const fixture = pruneFixture();
  try {
    assertDanglingLinksClearedFirst(fixture);
  } finally {
    rmSync(fixture.root, { recursive: true, force: true });
  }
});

test("#808 (control) only dangling links are removed: a link that resolves, and what is not a link, are kept", () => {
  const fixture = pruneFixture();
  try {
    assertOnlyDanglingLinksRemoved(fixture);
  } finally {
    rmSync(fixture.root, { recursive: true, force: true });
  }
});
