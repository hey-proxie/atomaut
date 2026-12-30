/** Starting a reviewer instance: its pane in its checkout, and the codex in it. */
import { herdrRun } from "../../agents/herdr-agents.ts";
import { closedNote } from "../../herdr-agents/close-workspace.ts";
import { openPane } from "../../herdr-agents/open-pane.ts";
import { OUTSIDE } from "../../review/review-trust.ts";
import { paneEnvironment, reviewerToStart, startInvocation, startRefusal } from "../../ticket-mode/reviewer-gate/reviewer-invocation.ts";
import { mintedRefusal } from "../../ticket-mode/reviewer-gate/reviewer-start-steps.ts";
import type { AgentSeat, MintForOrderInputs, OpenAndStartInputs, RunInvocationInputs, SpawnOrder, SpawnOutcome, SpawnReviewerOptions, StartInPaneInputs } from "./reviewer-start.types.ts";

/**
 * Start a reviewer instance for `order.session` -- a workspace labelled with that name, opened IN its checkout, and
 * a codex started in it with the profile of the order's cause -- and return the address it answers to. Its own
 * path beside row mode's `spawnWorker`: no role, no drain, no claim precheck, because a reviewer holds no row.
 *
 * THE ENVIRONMENT IS ALWAYS what `reviewerEnvironment` answers, with `env` laid over it key by key (#2498): a caller's `env` used to REPLACE it,
 * so a caller that named one variable started a pane with no session name and its verdicts posted UNSIGNED.
 *
 *
 * A11-303: A REVIEWER IS GIVEN A PRIVATE `TMPDIR` WHEN THE BOARD GIVES IT A BASE (`tmpBase`, `openPane`). Its acceptance and mutation runs wrote into the host's `/tmp` (884 entries in two hours); the directory is
 * `<tmpBase>/run-t-<session>`, which the board's sweep removes once herdr no longer lists the reviewer. The sandbox lets a codex reviewer write to the directory its `TMPDIR` names, so no `writable_roots` entry is needed.
 *
 * A11-1348: THE TOKEN IS IN THE TREE BEFORE THE PANE OPENS, so the reviewer reads it and never the key. An outside reviewer has no app.
 *
 * @param order the reviewer's order: its session, its cause, and the review's depth and trust
 * @param order.session the reviewer's session, the workspace labelled with that name
 * @param order.cause the order's cause, whose profile the codex is started with
 * @param order.causeKey the order's cause's key
 * @param order.reviewDepth the depth that sets the reviewer's effort; absent, the cause's own profile is what it was
 * @param order.trust whether the reviewer's pull request is inside the org; an outside one has no app
 * @param agents the seats, each with its label and live status
 * @param deps `cwd` is the verified checkout
 * @param deps.run how herdr commands run, defaulted to the real run
 * @param deps.env variables laid over the reviewer environment key by key (#2498)
 * @param deps.cwd the verified checkout the pane is opened in
 * @param deps.registry the reviewer entries the start is resolved against
 * @param deps.codexConfig reads the codex config, for the start refusal's trust note
 * @param deps.token mints the reviewer's token into the tree before the pane opens
 * @param deps.tmpBase the board's base for the reviewer's private `TMPDIR`
 */
export function spawnReviewer(order: SpawnOrder, agents: AgentSeat[], { run = defaultRun, env, cwd, registry, codexConfig, token, tmpBase }: SpawnReviewerOptions): SpawnOutcome {
  const start = reviewerToStart(order, agents, registry);
  if ("refusal" in start) return start;
  const minted = mintForOrder({ trust: order.trust, token, cwd });
  if (minted !== null) return mintedRefusal(start.session, minted);
  return openAndStart({ order, session: start.session, run, env, cwd, tmpBase, codexConfig });
}

function mintForOrder({ trust, token, cwd }: MintForOrderInputs): string | null {
  return trust === OUTSIDE || token === undefined ? null : token(cwd);
}

function openAndStart({ order, session, run, env, cwd, tmpBase, codexConfig }: OpenAndStartInputs): SpawnOutcome {
  const pane = openPane(run, session, { env: paneEnvironment(session, order.trust, { env, cwd, tmpBase }), cwd: cwd, tmpBase });
  if ("refusal" in pane) return pane;
  return startInPane({ order, run, codexConfig, session, paneId: pane.pane, workspace: pane.workspace });
}

function startInPane({ order, run, codexConfig, session, paneId, workspace }: StartInPaneInputs): SpawnOutcome {
  const invocation = startInvocation(order, session, paneId);
  if ("refusal" in invocation) return { refusal: `${invocation.refusal}${closedNote(run, workspace)}` };
  const refusal = runInvocation({ run, args: invocation.args, session, codexConfig, workspace });
  if (refusal !== null) return { refusal };
  return { label: session, workspace, profile: invocation.profile };
}

function runInvocation({ run, args, session, codexConfig, workspace }: RunInvocationInputs): string | null {
  try {
    run(args);
    return null;
  } catch (error) {
    return `${startRefusal(session, error, codexConfig)}${closedNote(run, workspace)}`;
  }
}

export const defaultRun = (arguments_: string[]) => herdrRun(arguments_);
