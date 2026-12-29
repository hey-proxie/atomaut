/**
 * `pr:open --hold "<what it waits for>"` (HEY-561): a ticket run opens its pull request as a draft held until the owner releases it, or holds one it already has open. The draft state is set on GitHub first and the line in the run's
 * `held-pulls.jsonl`, which the board and the hook read, second. A run can only hold: nothing here releases.
 *
 * @module
 */
import { EXIT_LANDED_THEN_FAILED, EXIT_NOTHING_SENT } from "../../pr-open/exit-codes.ts";
import { flagAfter, withBody } from "../../pr-open/invocation-arguments.ts";
import type { Invocation } from "../../pulls/pr-open.types.ts";
import { appendHeldPull, bodyWithHold, holdReasonRefusal, readHeldPulls } from "./held-pulls.ts";
import type { HeldPullView, HeldSend, HoldAlone, HoldAsk, HoldRun, OpenedHold, TakenHold } from "./hold-pull.types.ts";

const HOLD_FLAG = "--hold";

/** `argv` without `--hold <reason>` (or `--hold=<reason>`), which `gh` is never given, and the reason. PURE. */
export function takeHold(argv: string[]): TakenHold {
  const at = argv.findIndex((argument) => argument === HOLD_FLAG || argument.startsWith(`${HOLD_FLAG}=`));
  if (at === -1) return { argv };
  const isJoined = argv[at] !== HOLD_FLAG;
  const reason = isJoined ? argv[at].slice(HOLD_FLAG.length + 1) : argv[at + 1];
  const why = holdReasonRefusal(reason);
  if (why !== null) return { refusal: `pr-open: REFUSED -- ${why}. Nothing was sent to GitHub.` };
  if (argv.some((argument) => /^-[RH]/.test(argument))) return { refusal: "pr-open: REFUSED -- with `--hold`, write `--repo` and `--head` in full: the hold is made on the pull request they name. Nothing was sent to GitHub." };
  return { argv: argv.toSpliced(at, isJoined ? 1 : 2), reason };
}

/** Whether `argv` is an `edit` that sends no body, so `--hold` is all it asks. PURE. */
export function isHoldAlone(argv: readonly string[]): boolean {
  return argv[0] === "edit" && argv.every((argument) => !argument.startsWith("--body"));
}

/**
 * `invocation` as it is sent: an `edit` of a pull request the run holds keeps the line that says so, whatever body it sends.
 * @param invocation what is to be sent
 * @param run what a hold is made over, or undefined outside a ticket run
 */
export function keepingHeldLine(invocation: Invocation, run: HoldRun | undefined): Invocation {
  if (run === undefined || invocation.mode !== "edit") return invocation;
  const reason = heldReasonOf(run, invocation.rest[0], flagAfter(invocation.rest, "--repo"));
  return reason === null ? invocation : withBody(invocation, bodyWithHold(invocation.body, reason));
}

/** The reason the pull request numbered `number` in this tree's repository (or `repository`) is held by the record of `run` now, or null when it is not. */
function heldReasonOf(run: HoldRun, number: string, repository: string | null): string | null {
  const address = `https://github.com/${repository ?? run.slug()}/pull/${number}`.toLowerCase();
  const line = readHeldPulls(run.ticket.runDirectory).pulls.values().find(({ url }) => url.toLowerCase() === address);
  return line?.held === true ? line.reason : null;
}

/**
 * `edit <number> --hold "<reason>"` with no body: the body is read, told of the hold, and the pull request made a draft and recorded. No paperwork check stands between a run and holding its own pull request.
 * @param run what the hold is made over
 * @param asked the arguments after `edit`, the reason and the edit of the body
 */
export function holdAlone(run: HoldRun, asked: HoldAlone): number {
  const { rest, reason, edit } = asked;
  const [selector = "", ...flags] = rest;
  if (!isOnlyRepository(flags)) return refused(run, "`edit --hold` with no body takes `--repo` and nothing else: change the rest with an `edit` that sends the body");
  const view = ownPullOf(run, selector, flagAfter(flags, "--repo"));
  if (typeof view === "number") return view;
  const drafted = holdOwnPull(run, { view, reason });
  if (drafted !== 0) return drafted;
  return edit([selector, ...flags, "--body", bodyWithHold(view.body, reason)]) === 0 ? 0 : EXIT_LANDED_THEN_FAILED;
}

/**
 * A `create` or an `edit` with a body and `--hold`: the pull request is checked and sent as a held draft, then recorded as held.
 * @param run what the hold is made over
 * @param invocation what is to be sent
 * @param sending why it is held, and the send through every check
 */
export function sendHeld(run: HoldRun, invocation: Invocation, sending: HeldSend): number {
  return invocation.mode === "edit" ? editHeld(run, invocation, sending) : createHeld(run, invocation, sending);
}

/** An `edit` of the run's own pull request, then made a draft and recorded: see {@link sendHeld} for `run`, `invocation` and `sending`. */
function editHeld(run: HoldRun, invocation: Invocation, sending: HeldSend): number {
  const { reason, send } = sending;
  const own = ownPullOf(run, invocation.rest[0] ?? "", flagAfter(invocation.rest, "--repo"));
  if (typeof own === "number") return own;
  const sent = send((named) => withBody(named, bodyWithHold(named.body, reason)));
  return sent === 0 ? holdOwnPull(run, { view: own, reason }) : sent;
}

/** A `create` as a draft, then recorded: see {@link sendHeld} for `run`, `invocation` and `sending`. */
function createHeld(run: HoldRun, invocation: Invocation, sending: HeldSend): number {
  const { reason, send } = sending;
  const draft = invocation.rest.includes("--draft") ? [] : ["--draft"];
  const sent = send((named) => withBody(named, bodyWithHold(named.body, reason), draft));
  if (sent !== 0) return sent;
  const branch = flagAfter(invocation.rest, "--head") ?? run.git(["rev-parse", "--abbrev-ref", "HEAD"]);
  return recordOpenedHold(run, { reason, branch, repository: flagAfter(invocation.rest, "--repo") });
}

/**
 * The pull request `selector` names, when the run may hold it: open, in this tree's repository, with the ticket's branch as its head. Else the exit code, after the refusal is printed.
 * @param run what the hold is made over
 * @param selector the pull request's number
 * @param repository the `--repo` given, or null
 */
function ownPullOf(run: HoldRun, selector: string, repository: string | null): HeldPullView | number {
  const read = readOwn(run, selector, repository);
  return typeof read === "string" ? refused(run, read) : read;
}

/** Say over `run` `why` nothing is held, and answer the exit code of it. */
function refused(run: HoldRun, why: string): number {
  run.err(`pr-open: REFUSED -- ${why}. Nothing was sent to GitHub.\n`);
  return EXIT_NOTHING_SENT;
}

/** Whether `flags` are none, or `--repo` alone. PURE. */
const isOnlyRepository = (flags: readonly string[]): boolean => flags.length === 0 || (flags.length === 1 && flags[0].startsWith("--repo=")) || (flags.length === 2 && flags[0] === "--repo");

/** The pull request `selector` names, or why the run may not hold it: see {@link ownPullOf} for `run` and `repository`. */
function readOwn(run: HoldRun, selector: string, repository: string | null): HeldPullView | string {
  if (!/^\d+$/.test(selector)) return `\`edit\` takes the PR NUMBER first (got \`${selector}\`)`;
  const own = run.slug();
  const isHere = own !== undefined && (repository ?? own).toLowerCase() === own.toLowerCase();
  return isHere ? viewOwn(run, selector, own) : "a run holds only a pull request of this tree's repository";
}

/** The open pull request numbered `selector` of the repository `own` whose head is the ticket's branch, read through `run`, or why it is not the run's to hold. */
function viewOwn(run: HoldRun, selector: string, own: string): HeldPullView | string {
  try {
    return ownView(run.ticket, run.host.view(selector, own), selector);
  } catch (error) {
    return `PR #${selector} could not be read (${firstLine(error)})`;
  }
}

/** `view`, the pull request numbered `selector`, or why the run of `ticket` may not hold it. PURE. */
function ownView(ticket: HoldRun["ticket"], view: HeldPullView, selector: string): HeldPullView | string {
  if (view.state.toUpperCase() !== "OPEN") return `PR #${selector} is ${view.state.toLowerCase()}`;
  return view.headRefName === ticket.branch ? view : `PR #${selector}'s head is \`${view.headRefName}\`, not ${ticket.key}'s branch \`${ticket.branch}\`, so it is not this run's to hold`;
}

/** Make the run's own pull request (the `view` of what is `asked`) a draft and record the hold over `run`. A failure says what to run again. */
function holdOwnPull(run: HoldRun, asked: HoldAsk): number {
  const { view, reason } = asked;
  const [, repository, number] = /github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/.exec(view.url) ?? [];
  try {
    run.host.draft(repository, Number(number));
    return recorded(run, view.url, reason);
  } catch (error) {
    run.err(`pr-open: ${view.url} could not be made a draft (${firstLine(error)}), so it is not held. Run \`pr:open edit ${number} ${HOLD_FLAG} "<reason>"\` again.\n`);
    return EXIT_LANDED_THEN_FAILED;
  }
}

/** Record the hold on the pull request the create has just opened as a draft (`opened`), whose address is read back by the branch through `run`. */
function recordOpenedHold(run: HoldRun, opened: OpenedHold): number {
  const { reason, branch, repository } = opened;
  try {
    return recorded(run, run.host.view(branch, repository ?? run.slug() ?? "").url, reason);
  } catch (error) {
    run.err(`pr-open: the pull request exists, as a draft, but its address could not be read (${firstLine(error)}), so the hold was not recorded. Run only: pr:open edit <number> ${HOLD_FLAG} "${reason}"\n`);
    return EXIT_LANDED_THEN_FAILED;
  }
}

/** Append the hold on `url` for `reason` to the record of `run`: 0, or the exit code of a pull request that exists and is not recorded. Never throws. */
function recorded(run: HoldRun, url: string, reason: string): number {
  const { ticket, err } = run;
  try {
    appendHeldPull(ticket.runDirectory, { url, held: true, reason, who: null, at: new Date().toISOString() });
    return 0;
  } catch (error) {
    err(`pr-open: ${url} exists, as a draft, but its hold could not be recorded (${firstLine(error)}). Run only: pr:open edit ${url.split("/").at(-1)} ${HOLD_FLAG} "${reason}"\n`);
    return EXIT_LANDED_THEN_FAILED;
  }
}

/** The first line of what `error` says. PURE. */
const firstLine = (error: unknown): string => (Error.isError(error) ? error.message : String(error)).split("\n", 1)[0];
