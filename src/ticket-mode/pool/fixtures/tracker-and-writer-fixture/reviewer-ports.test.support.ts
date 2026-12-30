/** Reviewer ports for closing and retiring, re-reviewing and reposting a verdict, and one watch of the run they review. */

import type { ReviewBrief } from "../../../../plugins/contracts/reviewer.types.ts";
import type { RepostAnswer, ReviewerPort, ReviewerRef, ReviewerSettled } from "../../../reviewer-port/reviewer-port.ts";
import { roundStarted } from "../pull-and-reviewer-fixture/feedback-rounds.test.support.ts";
import { idleTeardown, idleVerdict } from "../pull-and-reviewer-fixture/reviewer-port-fakes.test.support.ts";
import type { PostedVerdict, RereviewControl, ReviewerLife, ReviewerStart, ReviewerWithGiven, UnpostedAnswers, WatchedRun } from "./reviewer-ports.test.support.types.ts";

/**
 * A reviewer port that starts its reviewer (open until it is closed), closes it as `closeAnswers` says in turn (`closed` once it has not been busy),
 * and retires a pull request as `retire` answers. `starts`, `closes` and `retired` record what the pool asked, in order.
 * @param given the answers of this port, each one a field below
 * @param given.closeAnswers the answer to each close, in turn
 * @param given.retire the answer to each retire, given the pull request
 * @param given.listedPulls the pull requests the session lists as its reviewers'
 */
export function reviewerWith({ closeAnswers = ["closed"], retire = () => ({ retired: true as const, report: null }), listedPulls = () => [] as string[] }: ReviewerWithGiven = {}) {
  const log = { starts: [] as ReviewerRef[], closes: [] as ReviewerRef[], retired: [] as string[] };
  let isOpen = false;
  const port = reviewerPortOf({ log, answers: [...closeAnswers], retire, listedPulls, isOpen: () => isOpen, setOpen: (isOpenNow: boolean) => { isOpen = isOpenNow; } });
  return { port, starts: log.starts, closes: log.closes, retired: log.retired };
}

function reviewerPortOf(given: ReviewerLife): ReviewerPort {
  const { log, retire, listedPulls, isOpen, setOpen } = given;
  return {
    async start(ref) { log.starts.push(ref); setOpen(true); return { label: "reviewer-7" }; },
    live: async () => isOpen(),
    close: closeOf(given),
    async retire(pr) { log.retired.push(pr); return retire(pr); },
    listedPulls: async () => listedPulls(),
    ...idleVerdict,
  };
}

function closeOf({ log, answers, setOpen }: ReviewerLife) {
  return async (ref: ReviewerRef) => {
    log.closes.push(ref);
    const state = answers.shift() ?? "closed";
    if (state === "closed") setOpen(false);
    return { state };
  };
}

/**
 * A reviewer port for the re-review tests: it records each start with the brief it was given, and its reviewer stays open and `working` until a test ends its turn (`end`), and closes only
 * once it has (a close of one still working is busy). `refuse` makes the next start refuse.
 */
export function rereviewer() {
  const starts: ReviewerStart[] = [];
  const closes: ReviewerRef[] = [];
  const reposts: string[] = [];
  const prompts: ReviewerRef[] = [];
  const control: RereviewControl = { open: false, turn: "working", refuse: null, file: null };
  const port: ReviewerPort = { ...rereviewStartAndClose(starts, closes, control), ...rereviewAnswers(reposts, prompts, control) };
  return { port, starts, closes, reposts, prompts, control, end: () => { control.turn = "ended"; } };
}

function rereviewStartAndClose(starts: ReviewerStart[], closes: ReviewerRef[], control: RereviewControl): Pick<ReviewerPort, "start" | "live" | "close"> {
  return {
    async start(ref: ReviewerRef, brief: ReviewBrief | undefined) {
      starts.push({ ref, brief });
      if (control.refuse !== null) return { refusal: control.refuse };
      Object.assign(control, { open: true, turn: "working" });
      return { label: "reviewer-7" };
    },
    live: async () => control.open,
    close: rereviewCloseOf(closes, control),
  };
}

function rereviewCloseOf(closes: ReviewerRef[], control: RereviewControl) {
  return async (ref: ReviewerRef) => {
    closes.push(ref);
    if (control.turn === "working") return { state: "busy" as const };
    Object.assign(control, { open: false });
    return { state: "closed" as const };
  };
}

function rereviewAnswers(reposts: string[], prompts: ReviewerRef[], control: RereviewControl): Pick<ReviewerPort, "retire" | "listedPulls" | "settled" | "verdictFileOf" | "repostVerdict" | "reprompt"> {
  return {
    retire: async () => ({ retired: true, report: null }),
    listedPulls: async () => [],
    settled: async () => (control.open ? control.turn : "gone"),
    verdictFileOf: () => control.file,
    async repostVerdict(ref: ReviewerRef, file: string) { reposts.push(file); return { posted: true }; },
    async reprompt(ref: ReviewerRef) { prompts.push(ref); return { prompted: true }; },
  };
}

/** The clock of the swept pools, in milliseconds: after the replies the tests post, and moved on by a test that posts later ones (a start's look is stamped with it, A11-235). */
export const sweptClock = { ms: 25 * 60_000 };

/**
 * A reviewer port whose reviewer has ended without a review on its head: `settled` answers `settled`, its verdict file is `file`, and each repost
 * answers the next of `reposts`. `posts` and `prompts` record what the pool asked, in order.
 */
export function unpostedReviewer({ file = "/work/verdict-1.md" as string | null, reposts = [] as RepostAnswer[], settled = "ended" as ReviewerSettled } = {}) {
  const starts: ReviewerRef[] = [];
  const posts: PostedVerdict[] = [];
  const prompts: ReviewerRef[] = [];
  const answers = [...reposts];
  const port: ReviewerPort = { ...unpostedStart(starts), ...idleTeardown, ...unpostedAnswers({ posts, prompts, answers, file, settled }) };
  return { port, starts, posts, prompts };
}

function unpostedStart(starts: ReviewerRef[]): Pick<ReviewerPort, "start" | "live"> {
  return {
    async start(ref: ReviewerRef) { starts.push(ref); return { label: "reviewer-7" }; },
    live: async () => false,
  };
}

function unpostedAnswers(given: UnpostedAnswers): Pick<ReviewerPort, "settled" | "verdictFileOf" | "repostVerdict" | "reprompt"> {
  const { posts, prompts, answers, file, settled } = given;
  return {
    settled: async () => settled,
    verdictFileOf: () => file,
    async repostVerdict(ref: ReviewerRef, path: string) { posts.push({ ref, file: path }); return answers.shift() ?? { refusal: "no answer was set", final: false }; },
    async reprompt(ref: ReviewerRef) { prompts.push(ref); return { prompted: true }; },
  };
}

/**
 * One watch of the run's pull requests and the round it queues.
 * @param context the run's setup, whose pool is watched
 * @param context.pool the pool that is watched
 * @param context.pool.watchFeedback the watch of the pull requests the pool runs
 */
export async function watched(context: WatchedRun): Promise<void> {
  await context.pool.watchFeedback();
  await roundStarted();
}
