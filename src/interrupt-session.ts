/**
 * HEY-69: `interrupt:session liaison` sends Escape to the liaison, and to nobody else. A spoken "stop" must halt the liaison's turn without waiting in any
 * queue. Escape stops the whole turn, a running foreground command included, and keeps the conversation; a background command goes on (docs/messaging.md,
 * "What Escape cancels").
 *
 * The one recipient it takes is `converse.ts`'s `RECIPIENT`, and Escape is sent only to a seat herdr reports `working`: to an idle one it does nothing, and
 * to a `blocked` one it would dismiss a permission or limit menu, which `wake/exit-and-limits.ts` owns.
 *
 * It exits `0` when it interrupted or there was nothing to interrupt, `2` when it refused (usage, another name, a liaison herdr does not list) and `1` on
 * a failure.
 */
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

import { herdrAgentName, herdrRun, readAgents } from "./herdr-agents.ts";
import { attempt } from "./lib/attempt.ts";
import { RECIPIENT } from "./messaging/converse.ts";
import { describeError } from "./messaging/ledger.ts";
import { homeSeatSession } from "./seat-session.ts";

export type InterruptOutcome = "interrupted" | "not-working" | "blocked" | "absent" | "refused" | "failed";
export type Interrupted = { outcome: InterruptOutcome; error?: string };

type Roster = { label: string; status: string; }[] | null;
type InterruptDeps = {
  run?: (args: string[]) => string; agents?: () => Roster;
  /** The herdr session the seat lives in: this host's ({@link homeSeatSession}) by default. */
  session?: string;
};
type Streams = { out?: (line: string) => void; err?: (line: string) => void };

/** The listener calls herdr synchronously inside the provider's loop, so it does not wait long for it. */
const HERDR_TIMEOUT_MS = 5_000;
const EXIT = { ok: 0, failed: 1, refused: 2 };
const EXIT_OF: Readonly<Record<InterruptOutcome, number>> = {
  interrupted: EXIT.ok, "not-working": EXIT.ok, blocked: EXIT.ok, absent: EXIT.refused, refused: EXIT.refused, failed: EXIT.failed,
};

/** The command: `argv` is one argument, the seat. Returns the exit code; `out` says a success, `err` anything else, and `deps` replace herdr. */
export function main(argv: string[], { out = (line) => console.log(line), err = (line) => console.error(line), ...deps }: InterruptDeps & Streams = {}): number {
  const [label, ...extra] = argv;
  if (label === undefined || extra.length > 0) {
    err(`usage: pnpm run interrupt:session ${RECIPIENT}`);
    return EXIT.refused;
  }
  const { outcome, error } = interruptSession({ label, ...deps });
  const code = EXIT_OF[outcome];
  (code === EXIT.ok ? out : err)(`interrupt:session ${label}: ${outcome}${error === undefined ? "" : ` (${error})`}`);
  return code;
}

/**
 * Sends Escape to the seat `label` when it is the liaison and working, asking the roster `agents` and typing through `run`, in the herdr `session` of this host's seats.
 * A host whose session cannot be told is a `failed` outcome with the reason. Never throws.
 */
export function interruptSession({ label, run = (args) => herdrRun(args, HERDR_TIMEOUT_MS), session, agents }: InterruptDeps & { label: string; }): Interrupted {
  if (label !== RECIPIENT) return { outcome: "refused", error: `only the ${RECIPIENT} can be interrupted, not "${label}"` };
  const asked = attempt(() => {
    const seatSession = session ?? homeSeatSession();
    const roster = agents ?? (() => readAgents(run, { session: seatSession }));
    return escapeWorking(label, roster(), run, seatSession);
  });
  return asked.ok ? asked.value : { outcome: "failed", error: describeError(asked.error) };
}

/** Sends Escape through `run`, in herdr's `session`, when `roster` lists the seat `label` as working. */
function escapeWorking(label: string, roster: Roster, run: (args: string[]) => string, session: string): Interrupted {
  if (roster === null) return { outcome: "failed", error: "herdr did not say which seats exist" };
  const seat = roster.find((agent) => agent.label === label);
  if (seat === undefined) return { outcome: "absent" };
  if (seat.status !== "working") return leftAlone(seat.status);
  run(["--session", session, "agent", "send-keys", herdrAgentName(label), "esc"]);
  return { outcome: "interrupted" };
}

/** What to say of a seat whose `status` is not `working`, so is sent nothing. `unknown` is not "nothing to stop": herdr cannot tell. */
function leftAlone(status: string): Interrupted {
  if (status === "idle" || status === "done") return { outcome: "not-working" };
  if (status === "blocked") return { outcome: "blocked" };
  return { outcome: "failed", error: `herdr reports it "${status}", so whether it is working is not known` };
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) process.exitCode = main(process.argv.slice(2));
