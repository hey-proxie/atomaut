/**
 * The starting tree of a competition, and the checks run on it: the default branch's files as one commit with no history, its dependencies, and the
 * repository's own check script. Everything that runs code of the tree runs in the sandbox.
 */
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { Manifest } from "../../ticket-eval/capture/case.types.ts";
import { checkScriptOf } from "../../ticket-eval/capture/code-host.ts";
import { jsonOf } from "../../ticket-eval/fields.ts";
import { layOut } from "../../ticket-eval/run/box.ts";
import { removeTree } from "../../ticket-eval/run/leftovers.ts";
import { installDependencies } from "../../ticket-eval/run/prepare.ts";
import type { Ran } from "../../ticket-eval/run/run.types.ts";
import { git, makeTaskTree } from "../../ticket-eval/run/task-tree.ts";
import { inWall } from "../../ticket-eval/run/wall.ts";
import type { Outcome } from "./review/review.types.ts";
import type { Base, CheckAsk, CommandAsk, StageRequest, StageRun,Start,UnmarkedAsk } from "./stage.types.ts";

/** Where the starting commit is kept: a stage that is started again builds from the same one, and the patches apply to it. */
const BASE_FILE = "base.json";
/**
 * Applies the candidate's patch and leaves no sign that one was applied: the patch is removed and the change is part of the one commit, as the starting
 * tree's files are. Without this a command that only looks for the patch would fail on a candidate and pass on the starting tree.
 */
const UNMARKED = 'git update-index -q --refresh && git apply --binary --whitespace=nowarn --index "$EVAL_TICKET_DIR/candidate.patch" && rm "${EVAL_TICKET_DIR:?}/candidate.patch" && git commit --quiet --amend --no-edit --no-verify --allow-empty && ';
/** Exits 0 when every script of its argument stands in `package.json` as it was. */
const SCRIPTS_KEPT = 'const now=require("./package.json").scripts??{};process.exit(Object.entries(JSON.parse(process.argv[1])).every(([name,text])=>now[name]===text)?0:1)';

/** Makes the starting tree of the stage under way, with its dependencies installed, from its `request` in its `work` folder with its `toolchain`, unbudgeted by `unbudgeted`. THROWS saying why no competition can run on it. */
export async function makeStart({ request, work, toolchain, unbudgeted }: StageRun): Promise<Start> {
  const folder = join(work, "start");
  const tree = join(folder, "tree");
  const { branch } = request.ticket;
  makeTaskTree(git, { source: request.clone, sha: startingCommit(request), folder: tree, branch });
  const check = checkIn(tree);
  const refused = await installDependencies({ folder, tree, context: { toolchain, launch: unbudgeted } });
  if (refused !== null) throw new Error(refused.reason);
  return { ready: { tree, branch }, check };
}

/** The commit a competition starts from: the one kept in `folder`, else the default branch `base` as it is fetched into `clone` now. */
function startingCommit({ clone, base, folder }: StageRequest): string {
  const kept = join(folder, BASE_FILE);
  if (existsSync(kept)) return (jsonOf(readFileSync(kept, "utf8"), kept) as Base).sha;
  git(["fetch", "--quiet", "--no-tags", "origin", base], clone);
  const sha = git(["rev-parse", "FETCH_HEAD"], clone).trim();
  writeFileSync(kept, `${JSON.stringify({ sha, branch: base })}\n`);
  return sha;
}

/** The command that runs the check of the repository in `tree`, failing first when a script the tree has now was changed since, so a change cannot rewrite its own check. THROWS when it states none: none is guessed. */
function checkIn(tree: string): string {
  const fileAt = (path: string): string | null => (existsSync(join(tree, path)) ? readFileSync(join(tree, path), "utf8") : null);
  const manifest = JSON.parse(fileAt("package.json") ?? "{}") as Manifest;
  const found = checkScriptOf(manifest, fileAt);
  if (found === null) throw new Error("the repository states no check:changed or test script for a known package manager");
  return `node -e ${quoted(SCRIPTS_KEPT)} ${quoted(JSON.stringify(manifest.scripts))} && ${found.run}`;
}

const quoted = (word: string): string => `'${word.replaceAll("'", String.raw`'\''`)}'`;

/**
 * Whether the check passes on a fresh copy of the starting tree, with the patch applied when there is one. A candidate is judged by its patch alone,
 * so nothing its builder left outside the patch, such as an altered dependency, makes it pass.
 * @param run the stage under way
 * @param ask what is checked
 */
export async function passes(run: StageRun, ask: CheckAsk): Promise<boolean> {
  return (await outcomeOf(run, ask, ask.start.check)) === "passed";
}

/** The status a program that was killed for its memory or time leaves. */
const KILLED = 137;

/**
 * How `command` ends on a fresh copy of the starting tree, with the patch of `ask` applied when there is one. One that ran past its time, was stopped or
 * was killed says nothing of the tree.
 * @param run the stage under way
 * @param ask the tree it runs on
 * @param command the shell command
 */
export async function outcomeOf(run: StageRun, ask: UnmarkedAsk, command: string): Promise<Outcome> {
  const box = join(run.work, "checks", ask.name);
  try {
    return outcomeIn(await ranIn(box, run, { ...ask, command }));
  } finally {
    removeTree(box);
  }
}

function outcomeIn({ status, isTimedOut }: Ran): Outcome {
  if (isTimedOut || status === null || status === KILLED) return "unknown";
  return status === 0 ? "passed" : "failed";
}

/** Runs `command`, in a shell of its own so that no `||` of it reaches past a patch that did not apply, with no sign of the patch when `isUnmarked`, in the folder `box`, made for it, of the repository `request` names, with its `toolchain`, `launch` and `deadline`: from the tree `start`, with `patch` applied when there is one. */
async function ranIn(box: string, { request, toolchain, launch, deadline }: StageRun, { start, patch, command, isUnmarked }: CommandAsk): Promise<Ran> {
  const place = layOut(box, { ready: { ...start.ready, input: { repository: request.repository } } }, { toolchain });
  if (patch !== null) copyFileSync(patch, join(place.ticket, "candidate.patch"));
  const applied = 'git apply --binary --whitespace=nowarn "$EVAL_TICKET_DIR/candidate.patch" && ';
  const apply = patch === null ? "" : (isUnmarked ? UNMARKED : applied);
  return launch(inWall({ ...place.wall, cwd: place.tree }, ["/bin/sh", "-c", `${apply}/bin/sh -c ${quoted(command)}`], deadline()));
}
