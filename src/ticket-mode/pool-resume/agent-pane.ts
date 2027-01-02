/**
 * The run's agent reached by its pane: the herdr target it is asked at, a read of its screen, and the prompt the board sends it.
 */
import { herdrReason, type ListedAgent } from "../../agents/herdr-agents.ts";
import { atRefusalLevel } from "../../herdr-agents/prompt-refusals.ts";
import { readSafetyPrompt } from "../pane-screen/safety-prompt.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { RunPlace } from "../pool/pool-paths.types.ts";
import type { Terminals } from "../terminals/index.types.ts";
import { terminalsOf } from "../terminals/terminals-of.ts";
import type { Prompting, Sender } from "./agent-pane.types.ts";

/**
 * The arguments of the prompt that sends `text` to the agent at `target`, in the board's session. PURE.
 * @param context The pool context.
 */
const promptArguments = (context: PoolContext, target: string, text: string): string[] => ["--session", context.settings.herdrSession, "agent", "prompt", target, text];

/** How long the board waits for herdr on a prompt or a listing it asks of a run's agent, in ms: the cut the synchronous call has always had. The wait holds no loop (A11-282). */
const PROMPT_MS = 30_000;

/** Why a prompt is not sent onto a dialog, in herdr's own word for it, which every sender already reads. */
const PROMPT_REFUSAL = "agent_blocked: its pane shows a dialog";

/**
 * Send `text` to a run's agent by its pane: null when herdr took it, or why it could not be sent. A prompt held the board thread for as long as herdr took, 300 ms and more, every time a worker was told of a pull request,
 * a budget or a wake (A11-282); the board's other work goes on while herdr answers. The sender does not send a refused text again, so herdr's refusal is written as an error; {@link offerToAgentAsync} is for one that does.
 * @param context The pool context.
 * @param place The run's place.
 */
export async function sendToAgentAsync(context: PoolContext, place: Pick<RunPlace, "name" | "pane">, text: string): Promise<string | null> {
  return promptAgent(context, place, { text });
}

/**
 * {@link sendToAgentAsync} for a sender that sends a refused `text` again (HEY-426): a refusal that only waits for the agent is left to the sender's own line.
 * @param context The pool context.
 * @param place The run's place.
 */
export async function offerToAgentAsync(context: PoolContext, place: Pick<RunPlace, "name" | "pane">, text: string): Promise<string | null> {
  return promptAgent(context, place, { text, resent: true });
}

async function promptAgent(context: PoolContext, place: Pick<RunPlace, "name" | "pane">, prompting: Prompting): Promise<string | null> {
  try {
    await promptUnlessAsked(context, place, prompting);
    return null;
  } catch (error) {
    return herdrReason(error);
  }
}

/**
 * Prompt a run's agent with `text`, unless its screen shows a dialog: a permission prompt, a trust question, a menu or one the board does not know. herdr refuses a prompt to an agent it reads as blocked, but takes one to a
 * pane it calls working, where a subagent may stand at such a dialog and the message's enter would press its selected choice (HEY-427). So the screen is read first, and a dialog on it throws as herdr's `agent_blocked`
 * does. A screen that cannot be read is prompted as before.
 * @param context The pool context.
 * @param place The run's place.
 * @param prompting What the agent is told, and whether the sender sends it again.
 * @param prompting.text What the agent is told.
 */
export async function promptUnlessAsked(context: PoolContext, place: Pick<RunPlace, "name" | "pane">, { text, ...options }: Prompting): Promise<void> {
  const target = await agentTargetAsync(context, place);
  if (readSafetyPrompt(await readScreen(context, { ...place, pane: target })) !== null) throw Object.assign(new Error(PROMPT_REFUSAL), { stderr: PROMPT_REFUSAL });
  await context.herdrCall(promptArguments(context, target, text), PROMPT_MS, options);
}

/**
 * The herdr target of a run's agent: its pane, or the root pane of the workspace herdr lists under the run's label, asked over `herdrCall` so the board thread's loop goes on while herdr answers (A11-282). Throws when
 * herdr lists no workspace for it, so a caller's refusal path says why. A run that has its pane asks herdr nothing. Never the agent's name: herdr 0.9.3 answers `agent_not_found` to it.
 * @param context The pool context.
 * @param place The run's place, with its pane when it has one.
 */
export async function agentTargetAsync(context: PoolContext, place: Pick<RunPlace, "name" | "pane">): Promise<string> {
  if (place.pane !== undefined) return place.pane;
  const terminals = terminalsOf(context);
  return rootPaneOfListed(await terminals.list(), place.name, terminals.paneOf);
}

/**
 * The root pane of the workspace herdr lists under `name`, or the refusal that says herdr lists none (a listing that failed lists none). PURE.
 * @param agents The pass's listing of the agents.
 * @param name The run's label.
 * @param paneOf Names the pane of a workspace.
 */
function rootPaneOfListed(agents: readonly ListedAgent[] | null, name: string, paneOf: Terminals["paneOf"]): string {
  const workspace = agents?.find((agent) => agent.label === name)?.workspace;
  if (workspace === undefined) throw new Error(`herdr lists no workspace for ${name}, so its agent has no pane to reach`);
  return paneOf(workspace);
}

/**
 * What a run's agent shows on screen now, or null when herdr cannot read it.
 * @param context The pool context.
 * @param place The run's place.
 */
export async function readScreen(context: PoolContext, place: Pick<RunPlace, "name" | "pane">): Promise<string | null> { try { return await context.herdrCall(["--session", context.settings.herdrSession, "agent", "read", await agentTargetAsync(context, place), "--source", "visible"], PROMPT_MS); } catch { return null; } }

/** A sender that sends a refused prompt again (HEY-426): how it prompts, and the level of its own line for a refusal. */
export const SENT_AGAIN: Sender = { send: offerToAgentAsync, levelled: atRefusalLevel };

/** A sender that does not: its refusal is an error, as written. */
export const SENT_ONCE: Sender = { send: sendToAgentAsync, levelled: (sentence) => sentence };
