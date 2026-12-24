/**
 * The spawner's claim: runs `row-claim` for a ready row from the role's launch worktree, and releases the claim again when it did not hold.
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";
import { type Routed } from "../../routes/engineer-route.ts";
import { sandboxGitEnv } from "../../lib/git-env.ts";
import { rowMention, type RowRef } from "../exit-and-limits.ts";
import { rowRefOfOrder, type ClaimedRow, type SpawnClaimer } from "../pull-request-spawn-orders.ts";
import { HOST_REPOS, PRIMARY_CHECKOUT } from "../fyi-queue.ts";
import type { RouteKey } from "./spawn-claimability-and-refusals.ts";
import { verdictLine, launchWorktree, installOfClaimLine } from "./claim-launch-and-release.ts";
import { tierOfRow, readRowForTier } from "./tier-and-route-of-rows.ts";
import type { RowForTier } from "./tier-and-route-of-rows.ts";
import { treeOfClosedPrBranch, settleGoneKept, claimTarget, keyedClone } from "./kept-trees-and-claim-target.ts";
import type { KeptClaim } from "./kept-trees-and-claim-target.ts";
/** Where `row-claim` lives, resolved from THIS file: the claim a spawn runs is the code the tick itself runs. */
export const ROW_CLAIM = fileURLToPath(new URL("../../row-claim.ts", import.meta.url));
/** One `git fetch` plus a claim (which fetches again and reads GitHub) -- generous, because a killed claim can land writes. */
const CLAIM_TIMEOUT_MS = 120_000;
/**
 * One process run, without `execFileSync`'s throw: the status decides what a claim MEANS (a refusal and a claim that landed and then failed are different exits), so it is read, not caught.
 */
export type Exec = (command: string, args: string[], options: { cwd: string, env: Record<string, string> }) => { status: number | null, output: string };

export const defaultExec: Exec = (command, args, { cwd, env }) => {
  const ran = spawnSync(command, args, { cwd, env: sandboxGitEnv(env), encoding: "utf8", timeout: CLAIM_TIMEOUT_MS });
  return { status: ran.status, output: `${ran.stdout ?? ""}${ran.stderr ?? ""}${ran.error ? ran.error.message : ""}` };
};

/** Exits of a claim that HELD: `STARTED` (0), and `STARTED ... BUT the Project Status could not be moved` (3, still claimed). */
export const CLAIM_LANDED = Object.freeze([0, 3]);

/** Exits after which the claim did NOT land: `NOT CLAIMED` (1) and `could not determine`/the launch refusal (2). */
const CLAIM_NOT_LANDED = Object.freeze([1, 2]);

type ClaimerOptions = { exec?: Exec; exists?: (path: string) => boolean; worktreesDir?: string; primary?: string; cloneOf?: (key: string) => { clone: string; } | { refusal: string; };
  settle?: (role: string) => void; kept?: (row: number) => KeptClaim | null; forget?: (row: number) => void;
  readRow?: (row: number, key?: string) => RowForTier; switchPath?: string; routes?: ReadonlyMap<RouteKey, Routed>; };

type ClaimSeams = Pick<Required<ClaimerOptions>, "exec" | "exists" | "worktreesDir" | "primary" | "cloneOf" | "settle" | "kept" | "forget">;

type ClaimOrder = Parameters<SpawnClaimer["claim"]>[0];

/**
 * The spawner's claim: `row-claim claim <row> --session=<role> --branch=agent/<slug>-<row> --worktree=../wt-<row>`,
 * run from the role's own launch worktree under the environment the agent will run in (`spawnEnvironment`), because a
 * claim writes labels and comments and must be attributed to the account the agent acts as (#916).
 *
 *
 *   every one a seam, so the claim is testable without a host: the defaults are the tick's own. `cloneOf` answers "where is the clone of
 *   this tracker key's repository" for a keyed row (#4685), by default `host.json`'s `clones`. `settle` drops a
 *   leftover registry entry for the role BEFORE the claim (see {@link settleAbsentInstance}, #2407). `kept` answers "did a release leave a
 *   worktree for this row" (#2470): the claim then ADOPTS it -- `--adopt=<the released holder>` on the recorded branch and path, creating
 *   nothing -- and `forget` drops the record once it has
 *
 * A keyed row is claimed from its own clone, since its launch tree, fetch and worktree belong to the repository its work is in: the first tracker's primary would make a worktree of the wrong one. The kept-tree ledger is keyed by the first tracker's row number, so a keyed row neither reads it nor forgets from it.
 *
 * @param options the seams the claim goes through, each with its default
 * @param options.exec the runner of the claim's commands
 * @param options.exists whether a path exists, following links
 * @param options.worktreesDir the directory the linked worktrees are made in
 * @param options.primary the primary checkout beside them
 * @param options.cloneOf the clone of a keyed tracker's repository
 * @param options.settle drops a leftover registry entry for a role before the claim
 * @param options.kept the tree a release left for a row, if any
 * @param options.forget drops a kept record once it has been adopted
 * @param options.readRow the reader of a row's details, for its tier
 * @param options.switchPath the decision switches file, for the tier
 * @param options.routes the routes a row's tier is read from
 */
export function spawnClaimer({ exec = defaultExec, exists = existsSync, worktreesDir = HOST_REPOS,
  primary = PRIMARY_CHECKOUT, cloneOf = keyedClone, settle = () => {}, kept = () => null, forget = () => {}, readRow = readRowForTier, switchPath, routes }: ClaimerOptions = {}): SpawnClaimer {
  const seams = { exec, exists, worktreesDir, primary, cloneOf, settle, kept, forget };
  return {
    claim: (order, role, env) => claimOrder({ order, role, env, seams }),
    release: (claimed, role, env) => releaseClaim({ claimed, role, env, exec }),
    tier: (claimed) => tierOfRow({ key: claimed.key ?? "", number: claimed.row }, { readRow, switchPath, routes }),
  };
}

function claimOrder({ order, role, env, seams }: { order: ClaimOrder; role: string; env: Record<string, string>; seams: ClaimSeams; }): ReturnType<SpawnClaimer["claim"]> {
  const ref = rowRefOfOrder(order);
  if (ref === null) return { refusal: `cannot tell which row "${order.causeKey}" is about, so cannot claim it` };
  const home = ref.key === "" ? { clone: seams.primary } : seams.cloneOf(ref.key);
  if ("refusal" in home) return { refusal: `cannot claim ${rowMention(ref)}: ${home.refusal}` };
  seams.settle(role);
  const launch = launchWorktree(role, { exec: seams.exec, exists: seams.exists, worktreesDir: seams.worktreesDir, primary: home.clone });
  if ("refusal" in launch) return launch;
  return claimInLaunch({ ref, order, role, env, launch, clone: home.clone, seams });
}

function claimInLaunch({ ref, order, role, env, launch, clone, seams }: { ref: RowRef; order: ClaimOrder; role: string; env: Record<string, string>; launch: { dir: string; }; clone: string; seams: ClaimSeams; }): ReturnType<SpawnClaimer["claim"]> {
  const { key, number: row } = ref;
  const record = key === "" ? seams.kept(row) : null;
  const left = settleGoneKept(record ?? treeOfClosedPrBranch(order, { exec: seams.exec, primary: clone, env }), { exists: seams.exists, exec: seams.exec, primary: clone, env, forget: () => { if (key === "") seams.forget(row); } }).left;
  const { claimed, args } = claimTarget({ ref, order, role, launchDir: launch.dir, worktreesDir: seams.worktreesDir, left, exists: seams.exists });
  const ran = seams.exec("node", [ROW_CLAIM, ...args], { cwd: launch.dir, env });
  const landed = /^STARTED/m.test(ran.output) && CLAIM_LANDED.includes(Number(ran.status));
  if (landed && seams.exists(claimed.worktree)) return claimLanded({ claimed, key, row, ran, forget: seams.forget });
  return claimUnheld({ ref, role, env, exec: seams.exec, claimed, ran });
}

/** What a claim that landed and created its tree needs to finish: the claim, the row's key and number, what the claim command printed, and the forgetter of kept records. */
type LandedPr = Readonly<{ claimed: ClaimedRow; key: string; row: number; ran: ReturnType<Exec>; forget: (row: number) => void; }>;

/**
 * The claim a landed run leaves behind: an adopted tree's kept record is forgotten when the row is the first tracker's, and the claim's reported
 * install is added to what is returned when its STARTED line names one.
 * @param pr the claim, the row's key and number, what the claim command printed, and the forgetter of kept records
 */
function claimLanded(pr: LandedPr): ClaimedRow {
  if (pr.claimed.adopted !== undefined && pr.key === "") pr.forget(pr.row);
  const install = installOfClaimLine(pr.ran.output);
  return install === undefined ? pr.claimed : { ...pr.claimed, install };
}

/** What a claim that did not hold is reported with: the row's ref, the role and env it was claimed as, the spawner, the claim itself and what the claim command printed. */
type UnheldPr = Readonly<{ ref: RowRef; role: string; env: Record<string, string>; exec: Exec; claimed: ClaimedRow; ran: ReturnType<Exec>; }>;

/**
 * The refusal a claim that did not hold is reported as: why it did not hold -- the tree it named was not created, or the claim's own verdict line --
 * and the clause saying whether the claim was released again (it is released unless the claim did not land at all, when nothing was written to undo).
 * @param pr the row's ref, the role and env, the spawner, the claim itself and what the claim command printed
 */
function claimUnheld(pr: UnheldPr): { refusal: string; } {
  const landed = /^STARTED/m.test(pr.ran.output) && CLAIM_LANDED.includes(Number(pr.ran.status));
  const why = landed ? `${pr.claimed.worktree} was not created` : verdictLine(pr.ran.output);
  const undone = landed || !CLAIM_NOT_LANDED.includes(Number(pr.ran.status)) ? releaseClaim({ claimed: pr.claimed, role: pr.role, env: pr.env, exec: pr.exec }) : "";
  return { refusal: `the claim of ${rowMention(pr.ref)} as ${pr.role} did not hold (${why})${undone}` };
}

/**
 * Release a claim this call made and could not use -- `row-claim decline`, which also removes the worktree it created
 * and refuses by name if that is dirty. NEVER THROWS, and says what remained, like {@link closedNote}.
 * An adopted tree is never removed by the undo: unlike one this call just made, it holds another instance's work. The gate decides a release (`claim-stall.ts`) and this performs it, since the parts that need a pane, a process or a row are this file's. Decline alone removes the recorded worktree and refuses while it is dirty, so an adopted tree is left in place with `--keep-worktree` and the next instance claims it there.
 *
 * @param given the claim to release, the role it was made as, the environment it ran under and the runner of the release's command
 * @param given.claimed the claim to release
 * @param given.role the role the claim was made as
 * @param given.env the environment the claim ran under
 * @param given.exec the runner of the release's command
 * @returns a clause to append to the refusal being reported
 */
export function releaseClaim({ claimed, role, env, exec }: { claimed: ClaimedRow; role: string; env: Record<string, string>; exec: Exec; }): string {
  const name = rowMention({ key: claimed.key ?? "", number: claimed.row });
  const tracker = claimed.key === undefined || claimed.key === "" ? [] : [`--tracker=${claimed.key}`];
  const ran = exec("node", [ROW_CLAIM, "decline", String(claimed.row), `--session=${role}`, ...tracker,
    ...(claimed.adopted ? ["--keep-worktree"] : [])], { cwd: claimed.launchDir, env });
  if (ran.status === 0) return ` -- the claim on ${name} was released`;
  return ` -- AND the claim on ${name} could NOT be released (${verdictLine(ran.output)}): the row is held by `
    + `"${role}" with no process, which nothing reads as a fault -- run \`node packages/agent-org/src/row-claim.ts `
    + `decline ${claimed.row} --session=${role}${tracker.map((flag) => ` ${flag}`).join("")}\` from a linked worktree`;
}
