/**
 * `atomaut improve publish` (HEY-642): one qualified proposal as one draft pull request, and no more than a draft: nothing here marks it ready, approves, arms or merges it. It is a person's
 * act, refused where the variables of a run the board started are set, and works only while the setting allows drafts.
 */
import { existsSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { leakRefusalReason } from "../../../lib/leak-patterns.ts";
import { checkBody } from "../../../pr-open/body-check-and-verify-stamp.ts";
import { sendToGitHub } from "../../../pr-open/create-send-and-labels.ts";
import { RUN_UNIT_ENV } from "../../run-scope/scope.ts";
import { TICKET_ENV } from "../../worktree-command.ts";
import { makeCandidate } from "../candidate.ts";
import { lockAttempt, removeWork, WORK_DIR } from "../folders.ts";
import { wordsHash } from "../patch-check.ts";
import { settingsNow } from "../written.ts";
import type { Added, DraftTree, PublishAsk, PublishDependencies, Qualified, Remade, Target } from "./publish.types.ts";
import { addedFiles, branchOf, draftBody, problemBranches, TITLE } from "./publish-text.ts";
import { branchesOf, commitDraft, originOf, pushDraft, refuseStale } from "./publish-tree.ts";
import { qualified } from "./qualified.ts";

const DEFAULT_PLAN_FILE = new URL("../../../ticket-eval/default-plan.json", import.meta.url);
const REAL_TREE: DraftTree = { remake: makeCandidate, originOf, refuseStale, branchesOf, commit: commitDraft, push: pushDraft };

const treeOf = ({ tree = REAL_TREE }: PublishDependencies): DraftTree => tree;

/** Opens the draft of the proposal `ask` names, with `dependencies`, and says so. THROWS why it may not be published. */
export async function publish(ask: PublishAsk, dependencies: PublishDependencies): Promise<string> {
  refuseBoardRun(dependencies);
  refuseSwitchedOff(dependencies);
  return publishAlone(ask, dependencies);
}

/** {@link publish} of `ask` with `dependencies`, as the one attempt or publication under way on the host. */
async function publishAlone(ask: PublishAsk, dependencies: PublishDependencies): Promise<string> {
  const release = lockAttempt(dependencies.board.stateDir);
  try {
    return await publishQualified(ask, dependencies);
  } finally {
    release();
  }
}

/** What the shell of a run the board started carries: a worker's ticket, the host file a batch or check run reads, and the unit of any run's pane. */
const RUN_VARIABLES = [TICKET_ENV.key, TICKET_ENV.host, RUN_UNIT_ENV];

function refuseBoardRun({ environment }: PublishDependencies): void {
  const set = RUN_VARIABLES.find((name) => (environment[name] ?? "") !== "");
  if (set !== undefined) throw new Error(`not published: this is a run the board started (${set} is set), and publishing is a person's act`);
}

function refuseSwitchedOff(dependencies: PublishDependencies): void {
  const settings = settingsNow({ dependencies });
  if (settings?.enabled !== true || settings.draftPulls !== true) {
    throw new Error("not published: drafts are off. Set tickets.improvements.enabled and tickets.improvements.draftPulls to true in the host file");
  }
}

/** Publishes the proposal `ask` names with `dependencies` once it qualifies, and removes the clone afterwards. */
async function publishQualified(ask: PublishAsk, dependencies: PublishDependencies): Promise<string> {
  const found = qualified(dependencies.board.stateDir, ask.id, readFileSync(DEFAULT_PLAN_FILE, "utf8"));
  try {
    return await opened(remade(found, ask, dependencies), dependencies);
  } finally {
    removeWork(found.folder);
  }
}

/** The candidate of `found` made again from its base and `patch.diff`, in the checkout `ask` names, by `dependencies`. THROWS when it is not the one the results name. */
function remade(found: Qualified, ask: PublishAsk, dependencies: PublishDependencies): Remade {
  const { folder, attempt } = found;
  const target = targetOf(ask, dependencies);
  const work = join(folder, WORK_DIR);
  const made = treeOf(dependencies).remake({ source: target.source, patch: join(folder, "patch.diff"), work, at: attempt.base });
  refuseOtherCandidate(found, made);
  return { ...found, made, target, work, head: branchOf(attempt.fingerprint, attempt.patchHash) };
}

/** Where the draft of `ask` goes, from the checkout its `repo` names, by the code host and git of `dependencies`. */
function targetOf({ repo }: PublishAsk, dependencies: PublishDependencies): Target {
  const source = resolve(repo ?? dependencies.toolRoot);
  const repository = dependencies.codeHost.repositoryOf(source);
  if (repository === undefined) throw new Error(`not published: the origin of ${source} is no repository of the code host: name an atomaut checkout with --repo`);
  return { source, repository, ...treeOf(dependencies).originOf(source) };
}

/** THROWS unless `made` is the candidate the `results` of a proposal name, made of the patch of its `attempt`, and its passage may be published. */
function refuseOtherCandidate({ attempt, results }: Qualified, made: Remade["made"]): void {
  const isSame = wordsHash(made.passage) === attempt.patchHash && made.candidate === results.candidate.sha && results.baseline.sha === attempt.base;
  if (!isSame) throw new Error("not published: patch.diff on its base is not the candidate the results were made from");
  const leak = leakRefusalReason(made.passage);
  if (leak !== null) throw new Error(`not published: ${leak}`);
}

/** Checks, commits, pushes and opens the `draft` with `dependencies`, and says so. */
async function opened(draft: Remade, dependencies: PublishDependencies): Promise<string> {
  const tree = treeOf(dependencies);
  tree.refuseStale(draft.made, draft.target, dependencies.now());
  refuseAlreadyOpen(draft, dependencies);
  const added = addedFiles(draft.head);
  await tree.commit(draft, added);
  const bodyFile = checkedBody(draft, added, dependencies);
  refuseSwitchedOff(dependencies);
  tree.push(draft);
  send(draft, bodyFile, dependencies);
  return `a draft pull request is opened on ${draft.target.repository} from ${draft.head}`;
}

/**
 * THROWS when a draft of the same problem is open, or this patch's branch ever had a pull request: by the problem of `attempt`, the branches of `target`, the branch `head` and the code host of
 * `dependencies`.
 */
function refuseAlreadyOpen({ attempt, target, head }: Remade, dependencies: PublishDependencies): void {
  const pullsOf = (branch: string) => dependencies.codeHost.pullsOf(target.repository, branch);
  const own = pullsOf(head);
  const others = treeOf(dependencies).branchesOf(target, problemBranches(attempt.fingerprint)).filter((branch) => branch !== head);
  const open = [...own, ...others.flatMap((branch) => pullsOf(branch))].find(({ state }) => state === "OPEN");
  if (open !== undefined) throw new Error(`not published: an open draft for the same problem is there, pull request #${open.number} of ${target.repository}`);
  if (own.length > 0) throw new Error(`not published: this patch was already opened, as pull request #${own[0].number} of ${target.repository}`);
}

/**
 * The file of the body of `draft`, once it passes the check `pr:open` makes of one: its Acceptance run in the clone by `accept`, with the dependencies of the checkout the draft is made from, and
 * the `added` files read as the commit holds them. THROWS what the check says otherwise.
 */
function checkedBody(draft: Remade, added: readonly Added[], { accept }: PublishDependencies): string {
  const { made: { clone, path }, folder, target } = draft;
  linkModules(target.source, clone);
  const body = draftBody(draft);
  const { ok, lines } = checkBody(body, { run: (command) => accept(command, clone), ...changeOf(path, added) });
  if (!ok) throw new Error(`not published: the draft did not pass its check:\n${lines.join("\n")}`);
  const bodyFile = join(folder, "pull-request.md");
  writeFileSync(bodyFile, body);
  return bodyFile;
}

/** What the check reads of a commit that changes `path` and adds the `added` files, which it reads as the commit holds them. */
function changeOf(path: string, added: readonly Added[]) {
  const adds = added.map((file) => file.path);
  const readFile = (wanted: string): string => added.find((file) => file.path === wanted)?.text ?? "";
  return { diff: { ok: true as const, files: [path, ...adds], added: adds }, readFile };
}

/** Gives `clone` the dependencies of the checkout `source`, which the Acceptance runs with. */
function linkModules(source: string, clone: string): void {
  const modules = join(source, "node_modules");
  if (existsSync(modules) && !existsSync(join(clone, "node_modules"))) symlinkSync(modules, join(clone, "node_modules"));
}

/**
 * Opens the draft for the branch `head` against `branch` of `repository`, with the body in `bodyFile`, through `codeHost`. What `pr:open`'s sender says is written for a run the board watches, so it is
 * kept, and shown only when the create fails.
 */
function send({ target: { repository, branch }, head }: Remade, bodyFile: string, { codeHost }: PublishDependencies): void {
  const rest = ["--repo", repository, "--head", head, "--base", branch, "--draft", "--title", TITLE, "--body-file", bodyFile];
  const said: string[] = [];
  const code = sendToGitHub("create", rest, { run: codeHost.gh, git: () => head, owner: () => null, arm: false, err: (line) => { said.push(line); } });
  if (code !== 0) throw new Error(`the draft was not opened. ${head} is pushed, so the same command again opens it\n${said.join("")}`);
}
