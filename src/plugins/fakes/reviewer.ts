// @ts-check
// module: the in-memory reviewer (A11-158) -- the reference that passes `runReviewerConformance`, and what core's tests use in place of the atomic reviewer
//
// IT STARTS NOTHING: a reviewer is a record of a head. A test sets the verdict file a reviewer wrote and how its turn stands (`wrote`, `turn`), what its pane shows (`showing`), makes the host refuse
// (`refuseWith`), says what a reviewer shows of its progress (`progressing`), and reads what the pool did (`started`, `closed`, `retired`, `reposted`, `reprompted`, `nudged`).
import type { BlockedRead, ReviewBrief, Reviewer, ReviewerDialog, ReviewerPort, ReviewerProgress, ReviewerRef, ReviewerSettled, RetireHow, StartHow } from "../contracts/reviewer.ts";

const key = ({ pr, head }: ReviewerRef): string => `${pr}@${head}`;

export function createFakeReviewer(refusalOfHost: string | null = null) {
  let refusal = refusalOfHost;
  let loaded = false;
  const live = new Map<string, { label: string; turn: ReviewerSettled }>();
  const checkout = fakeCheckout();
  const started: ReviewerRef[] = [];
  /** The brief each start and each reprompt was given, in order (A11-156): what the pool told the reviewer of the ticket and of the replies. */
  const briefs: (ReviewBrief | undefined)[] = [];
  const closed: ReviewerRef[] = [];
  const retired: string[] = [];
  const reposted: { ref: ReviewerRef; file: string }[] = [];
  const reprompted: ReviewerRef[] = [];
  const stalls = fakeProgress((ref) => entryOf(ref) !== undefined);
  const panes = fakePanes((ref) => entryOf(ref) !== undefined);
  const entryOf = (ref: ReviewerRef) => live.get(key(ref));

  const reviewer: Reviewer = {
    async load() {
      loaded = true;
    },
    refusal() {
      if (!loaded) throw new Error("the reviewer is not loaded: load() runs before a pool with reviewers is made");
      return refusal;
    },
    async start(ref, brief, how) {
      if (refusal !== null) return { refusal };
      started.push(ref);
      stalls.startedHow.push(how);
      briefs.push(brief);
      live.set(key(ref), { label: `fake-reviewer-${started.length}`, turn: "working" });
      return { label: entryOf(ref)!.label };
    },
    live: async (ref) => live.has(key(ref)),
    async close(ref) {
      const entry = entryOf(ref);
      if (entry === undefined) return { state: "gone" };
      if (entry.turn === "working") return { state: "busy" };
      live.delete(key(ref));
      closed.push(ref);
      return { state: "closed" };
    },
    async retire(pr, how) {
      stalls.retiredHow.push(how);
      checkout.forget(pr, live);
      retired.push(pr);
      return { retired: true, report: null };
    },
    listedPulls: async () => [...new Set([...live.keys()].map((held) => held.slice(0, held.lastIndexOf("@"))))],
    settled: async (ref) => entryOf(ref)?.turn ?? "gone",
    verdictFileOf: (ref) => checkout.fileOf(ref),
    blockedOf: (ref) => checkout.blockOf(ref),
    async repostVerdict(ref, file) {
      reposted.push({ ref, file });
      return entryOf(ref) === undefined ? { refusal: `no reviewer for ${ref.pr}`, final: false } : { posted: true };
    },
    async reprompt(ref, brief) {
      reprompted.push(ref);
      briefs.push(brief);
      return entryOf(ref) === undefined ? { refusal: `no reviewer for ${ref.pr}` } : { prompted: true };
    },
    unblock: panes.unblock,
    progress: stalls.progress,
    nudge: stalls.nudge,
  };

  const wrote = (ref: ReviewerRef, file: string | null): void => {
    const entry = entryOf(ref);
    if (entry === undefined) throw new RangeError(`fake reviewer: none is live for ${key(ref)}`);
    entry.turn = "ended";
    checkout.keep(ref, file);
  };

  return Object.assign(reviewer, {
    /** Make the host refuse (or stop refusing) to start a reviewer, as `refusal()` says. */
    refuseWith(reason: string | null) {
      refusal = reason;
    },
    /** The reviewer for `ref` ended its turn, having written `file` (or none). */
    wrote,
    /** The reviewer for `ref` ended its turn with no verdict file, having written why (`read`, HEY-275). */
    wroteBlock(ref: ReviewerRef, read: BlockedRead) {
      wrote(ref, null);
      checkout.keepBlock(ref, read);
    },
    /** The reviewer for `ref` is blocked on a dialog (`showing`), which `unblock` answers or leaves stuck, or on none (null). */
    showing: panes.showing,
    progressing: stalls.progressing,
    nudged: stalls.nudged, startedHow: stalls.startedHow, retiredHow: stalls.retiredHow,
    started, briefs, closed, retired, reposted, reprompted, unblocked: panes.unblocked,
  });
}

/** What each live reviewer (`isLive`) shows of its progress, by `url@head` (HEY-260; null, as before any is set, is none to judge), the continues sent, and how each start and retire was asked. */
function fakeProgress(isLive: (ref: ReviewerRef) => boolean) {
  const shown = new Map<string, ReviewerProgress>();
  const calls: Calls = { nudged: [], startedHow: [], retiredHow: [] };
  return { ...calls, ...progressSeams(shown, calls, isLive) };
}

type Calls = Readonly<{ nudged: ReviewerRef[]; startedHow: (StartHow | undefined)[]; retiredHow: (RetireHow | undefined)[] }>;

/** The progress methods over what each reviewer has `shown`, recording its continues in `nudged`, for the reviewers `isLive` says are there. */
function progressSeams(shown: Map<string, ReviewerProgress>, { nudged }: Calls, isLive: (ref: ReviewerRef) => boolean) {
  const nudge = async (ref: ReviewerRef) => {
    nudged.push(ref);
    return isLive(ref) ? { prompted: true as const } : { refusal: `no reviewer for ${ref.pr}` };
  };
  const progress = async (ref: ReviewerRef): Promise<ReviewerProgress | null> => (isLive(ref) ? (shown.get(key(ref)) ?? null) : null);
  return { progressing: progressingOf(shown), progress, nudge };
}

/** Sets in `shown` what a reviewer shows, or nothing to judge. */
const progressingOf = (shown: Map<string, ReviewerProgress>) => (ref: ReviewerRef, progress: ReviewerProgress | null): void => {
  if (progress === null) shown.delete(key(ref));
  else shown.set(key(ref), progress);
};

/**
 * The verdict file each head's reviewer wrote, by `url@head` (A11-290): it stays in the checkout when the reviewer closes, as the atomic reviewer's does, until the pull request is retired, so the board can read the verdict of a
 * re-review the door refused after the reviewer is gone.
 */
function fakeCheckout() {
  const files = new Map<string, string>();
  const blocks = new Map<string, BlockedRead>();
  return {
    keepBlock: (ref: ReviewerRef, read: BlockedRead): void => { blocks.set(key(ref), read); },
    blockOf: (ref: ReviewerRef): BlockedRead | null => blocks.get(key(ref)) ?? null,
    keep: (ref: ReviewerRef, file: string | null): void => { if (file === null) files.delete(key(ref)); else files.set(key(ref), file); },
    fileOf: (ref: ReviewerRef): string | null => files.get(key(ref)) ?? null,
    /** Forgets what the checkout holds for `pr`, and the reviewers in `live` for it: its pull request is retired. */
    forget: (pr: string, live: Map<string, unknown>): void => { for (const held of [files, blocks, live]) [...held.keys()].forEach((each) => { if (each.startsWith(`${pr}@`)) held.delete(each); }); },
  };
}

/** What each reviewer's pane shows, by `url@head` (A11-221): the answer `unblock` gives (null for a reviewer that is not live), set by a test, and every ref it was asked about. */
function fakePanes(isLive: (ref: ReviewerRef) => boolean) {
  const dialogs = new Map<string, ReviewerDialog>();
  const unblocked: ReviewerRef[] = [];
  return {
    unblocked,
    unblock: async (ref: ReviewerRef): Promise<ReviewerDialog | null> => {
      unblocked.push(ref);
      return isLive(ref) ? (dialogs.get(key(ref)) ?? null) : null;
    },
    showing: (ref: ReviewerRef, dialog: ReviewerDialog | null): void => {
      if (dialog === null) dialogs.delete(key(ref));
      else dialogs.set(key(ref), dialog);
    },
  };
}

/**
 * A port a test wrote by hand, as a loaded reviewer that can start here (or, with `refusal`, one that cannot): a pool is given a `Reviewer`, and a test of one pool behaviour needs only the
 * port's answers, not the fake's record of what it did.
 */
export function reviewerOver(port: ReviewerPort, refusal: string | null = null): Reviewer {
  return { ...port, load: async () => undefined, refusal: () => refusal };
}
