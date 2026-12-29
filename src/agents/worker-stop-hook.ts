// @ts-check
/**
 * The `Stop` hook of a worker: a turn that holds a claimed row may not end with no pull request and no declaration.
 */
import { readFileSync } from "node:fs";

import { thrownFields } from "../lib/thrown.ts";
import { lastDeliveredTo } from "../worker-state/declaration-reading.ts";
import { readDeclarations, WORKER_STATE_DIR } from "../worker-state/declaration-store.ts";
import { isWorkerSession } from "../worker-state/tell-blocked.ts";
import { claimedRowOf, rowWord } from "../worker-stop-hook/claim.ts";
import { liveSeams } from "../worker-stop-hook/live-seams.ts";
import { isContinuing, parsePayload } from "../worker-stop-hook/payload.ts";
import { otherRegionRepos, ownedByRowOf, prsOrFailure, scanElsewhere } from "../worker-stop-hook/pull-search.ts";
import { decideRefusalStop } from "../worker-stop-hook/refusal.ts";
import { satisfiedResult } from "../worker-stop-hook/refusal-count.ts";
import type { HookPayload, HookResult, MainOptions, PrPredicate, RefusalStopBound, Seams, StopAsk } from "./worker-stop-hook.types.ts";

export { answeredBlockOf, MAX_REFUSALS } from "../worker-stop-hook/worker-stop-hook-bound.ts";

/** The directory, under the host's state directory, holding one `<session>.json` count per worker. Beside `worker-state/`, never in it (see the header). */
export const STOP_HOOK_DIR = "worker-stop-hook";

/**
 * The hook. Exit 0 allows the stop (and may say why on stderr); exit 2 refuses it with the reason on stderr; anything else Claude Code treats as a failed hook that
 * does not block, so a crash here fails open and a throw is turned into a said allowance below rather than left to be one.
 * @param stdin the hook's payload, as read from stdin
 * @param options the arguments, environment and seams to run with
 * @param options.argv the command-line arguments
 * @param options.env the environment
 * @param options.seams the seams to run with, the live ones when omitted
 */
export async function main(stdin: string, options: MainOptions = {}): Promise<HookResult> {
  const { argv = process.argv.slice(2), env: environment = process.env, seams = liveSeams } = options;
  const parsed = parsePayload(stdin);
  if ("unreadable" in parsed) return { code: 0, say: [`worker:stop-hook: the hook payload could not be read (${parsed.unreadable}), so the stop is ALLOWED.`] };
  if (isContinuing(parsed.payload)) return { code: 0, say: [] };
  return askSeams({ payload: parsed.payload, argv, env: environment, seams });
}

/**
 * The seams are asked for, and the decision made from their answers. A throw from either is a said allowance, never a crash.
 * @param args the payload, argv, env and seams the hook is asked with
 * @param args.payload the hook's payload, already read and not continuing
 * @param args.argv the command-line arguments
 * @param args.env the environment
 * @param args.seams the seams to ask
 */
async function askSeams({ payload, argv, env, seams }: StopAsk): Promise<HookResult> {
  try {
    return runHook(payload, await seams(argv, env));
  } catch (error) {
    return { code: 0, say: [`worker:stop-hook: could not ask (${String(thrownFields(error).message ?? error).split("\n", 1)[0]}), so the stop is ALLOWED.`] };
  }
}

/**
 * The decision, and its effects on the count file and the failure ledger. Never throws: every read that fails is an allowance that says so. A declaration counts as fresh from the session's last delivered turn, the boundary the gate uses, and the hook asks only whether one was made, never whether it still holds. A merged pull request is the row's deliverable landed, and refusing a turn after it would send the worker looking for something to declare. A deliverable whose Region names another code repository is its pull request there, so only the repositories the Region names are asked. A read that fails allows the stop and says why, since absence is not proof, and a hook that refused on what it could not read would refuse every worker the day GitHub is down.
 * @param payload the hook's payload
 * @param seams the host's answers
 */
export function runHook(payload: HookPayload, seams: Seams): HookResult {
  if (isContinuing(payload)) return allow();
  const { session, stateDir } = seams;
  if (session === null || !isWorkerSession(session)) return allow();
  const claim = claimedRowOf(session, seams.trackers);
  if (claim === null) return allow();
  const countPath = `${stateDir}/${STOP_HOOK_DIR}/${session}.json`;
  const row = rowWord(claim.key, claim.row);
  return decideClaimedStop({ session, stateDir, claim, seams, countPath, row });
}

function allow(...say: string[]): HookResult {
  return { code: 0, say };
}

function decideClaimedStop(bound: RefusalStopBound): HookResult {
  const { session, stateDir, countPath, row } = bound;
  const declarations = readDeclarations(`${stateDir}/${WORKER_STATE_DIR}`);
  if (declarations === null) return allow(`worker:stop-hook: the declarations in ${stateDir}/${WORKER_STATE_DIR} could not be read, so the stop of ${session} is ALLOWED (UNREAD, which is not "no declaration").`);
  const turnStartedAt = lastDeliveredTo(wakeLedgerText(`${stateDir}/wake-ledger`), session) ?? 0;
  const declared = declarations.byClaimant.get(session);
  if (declared !== undefined && declared.at >= turnStartedAt) return satisfiedResult(session, countPath, row);
  return decideAfterPulls(bound);
}

function decideAfterPulls(bound: RefusalStopBound): HookResult {
  const { session, claim, seams, countPath, row } = bound;
  const prs = prsOrFailure(claim.repo, seams);
  if (typeof prs === "string") return allow(`worker:stop-hook: the pull requests of ${claim.repo} could not be read (${prs}), so the stop of ${session} is ALLOWED (UNREAD, which is not "no pull request").`);
  const isOwnedByRow = ownedByRowOf(bound);
  if (prs.some(isOwnedByRow)) return satisfiedResult(session, countPath, row);
  return decideAfterElsewhere(bound, isOwnedByRow);
}

function decideAfterElsewhere(bound: RefusalStopBound, isOwnedByRow: PrPredicate): HookResult {
  const { session, claim, seams, countPath, row } = bound;
  const elsewhere = otherRegionRepos(claim, seams);
  if (typeof elsewhere === "string") return allow(`worker:stop-hook: the \`## Region\` of ${claim.repo}#${claim.row} could not be read (${elsewhere}), so the stop of ${session} is ALLOWED (UNREAD, which is not "no pull request").`);
  const scan = scanElsewhere(elsewhere, seams, isOwnedByRow);
  if (scan.owned) return satisfiedResult(session, countPath, row);
  if (scan.unread.length > 0) return allow(`worker:stop-hook: the pull requests of ${scan.unread.join(", ")} could not be read, so the stop of ${session} is ALLOWED (UNREAD, which is not "no pull request").`);
  return decideRefusalStop(bound);
}

/**
 * The wake ledger's text, `""` when it cannot be read: with no delivery on record any declaration counts as fresh, which errs toward allowing.
 * @param path the wake ledger's file
 */
function wakeLedgerText(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}
