/** `prompt:session`: the command's arguments, its herdr session and its sender, then the order is delivered or queued. */
import { readFileSync } from "node:fs";

import { herdrRun, readAgents } from "../agents/herdr-agents.ts";
import { refuseUnknownFlags } from "../lib/cli-flags.ts";
import { CommandStopError } from "../lib/processes/command-end.ts";
import { factOf } from "../lib/unreadable.ts";
import { promptOrQueue } from "../prompt-session/deliver-or-queue.ts";
import { EXIT } from "../prompt-session/exit-codes.ts";
import { resolveSender } from "../prompt-session/sender-identity.ts";
import { DECISION_FLAG, FYI_FLAG, NEEDS_DECISION_FLAG, parseStance } from "../prompt-session/stance-declaration.ts";
import { homeSeatSession, SeatSessionRefusalError } from "../seat/seat-session.ts";
import { handoffQueuePath, ledgerPathFrom } from "../ticket-mode/seat-prompt/handoff-queue.ts";
import type { CommandOrder, ParsedArguments } from "./prompt-session.types.ts";

/**
 * herdr, one call, as `prompt:session` runs it. Exported so `converse.ts` can hand `promptOrQueue` the same runner without spawning anything itself (the no-executor scan bounds that).
 * @param arguments_ the herdr command words, as `herdrRun` takes them
 */
export const defaultRun = (arguments_: string[]) => herdrRun(arguments_);

/**
 * The `--ledger` flag names the directory of the handoff queue, which must be the one the chat listener delivers from. The text may come on stdin, because a shell argument holding backticks runs as command substitution.
 */
export function main(): number {
  refuseUnknownFlags(["--ledger", DECISION_FLAG, FYI_FLAG, NEEDS_DECISION_FLAG], {
    entry: new URL("prompt-session.ts", import.meta.url).href, command: "node packages/agent-org/src/sessions/prompt-session.ts" });
  const { stance, label, text } = commandOrder(process.argv.slice(2));
  const queue = handoffQueuePath(ledgerPathFrom(process.argv));
  const session = homeSeatSessionOrExit();
  const agents = factOf(readAgents({ run: defaultRun, session }), "herdr did not say which seats exist");
  const sender = resolveSender(defaultRun, process.env.HERDR_WORKSPACE_ID, session);
  return promptOrQueue({ run: defaultRun, label, text, agents, path: queue, stance, sender, session });
}

const USAGE_MESSAGE = "usage: pnpm run prompt:session <label> \"<text>\"   (or text on stdin)";

/** @param arguments_ the command-line arguments after the program name */
function commandOrder(arguments_: string[]): CommandOrder {
  const parsed = parseStance(arguments_);
  if ("refusal" in parsed && parsed.refusal) refuseAndExit(parsed.refusal.trimEnd());
  const { stance, rest: operands } = parsed as ParsedArguments;
  const [label, ...rest] = operands;
  const text = rest.join(" ") || readFileSync(0, "utf8").trim();
  if (!label || !text) refuseAndExit(USAGE_MESSAGE);
  return { stance, label, text };
}

function refuseAndExit(message: string): never {
  throw new CommandStopError(message, EXIT.REFUSED);
}

/** {@link homeSeatSession}, or the command's refusal (nothing is typed into a session that is only guessed). */
function homeSeatSessionOrExit(): string {
  try {
    return homeSeatSession();
  } catch (error) {
    return exitRefusing(error);
  }
}

/**
 * Ends the command with `EXIT.REFUSED` and what a {@link SeatSessionRefusalError} says; anything else was not expected, and is thrown on.
 * @param error the thrown value
 */
function exitRefusing(error: unknown): never {
  if (!(error instanceof SeatSessionRefusalError)) throw error;
  throw new CommandStopError(error.message, EXIT.REFUSED, { cause: error });
}
