// @ts-check
import type { BlockedRead, ReviewBrief, Reviewer, ReviewerDialog, ReviewerPort, ReviewerProgress, ReviewerRef, ReviewerSettled, RetireHow, StartHow } from "../contracts/reviewer.types.ts";

const key = ({ pr, head }: ReviewerRef): string => `${pr}@${head}`;

type FakeReviewer = {
  refusal: string | null;
  loaded: boolean;
  live: Map<string, { label: string; turn: ReviewerSettled }>;
  checkout: ReturnType<typeof fakeCheckout>;
  started: ReviewerRef[];
  briefs: (ReviewBrief | undefined)[];
  closed: ReviewerRef[];
  retired: string[];
  reposted: { ref: ReviewerRef; file: string }[];
  reprompted: ReviewerRef[];
  stalls: ReturnType<typeof fakeProgress>;
  panes: ReturnType<typeof fakePanes>;
  markLoaded: () => void;
  setRefusal: (reason: string | null) => void;
};

/**
 * A reviewer is a record of a head: it starts nothing, and a test sets what it wrote and how its turn stands.
 * @param refusalOfHost the reason the host refuses to start a reviewer, or null when it starts them
 */
export function createFakeReviewer(refusalOfHost: string | null = null) {
  const fake: FakeReviewer = {
    refusal: refusalOfHost, loaded: false, live: new Map(), checkout: fakeCheckout(),
    started: [], briefs: [], closed: [], retired: [],
    reposted: [], reprompted: [], stalls: fakeProgress((ref) => fake.live.has(key(ref))), panes: fakePanes((ref) => fake.live.has(key(ref))),
    markLoaded: () => { fake.loaded = true; }, setRefusal: (reason) => { fake.refusal = reason; },
  };
  const reviewer: Reviewer = { ...lifecycleOf(fake), ...readsOf(fake), ...requestsOf(fake) };
  return Object.assign(reviewer, { ...controlsOf(fake), ...recordsOf(fake), ...stallRecordsOf(fake) });
}

function lifecycleOf(fake: FakeReviewer): Pick<Reviewer, "load" | "refusal" | "start" | "live" | "close" | "retire"> {
  return {
    load: async () => { fake.markLoaded(); },
    refusal: () => refusalOf(fake),
    start: async (ref, brief, how) => startOf({ fake, ref, brief, how }),
    live: async (ref) => fake.live.has(key(ref)),
    close: async (ref) => closeOf(fake, ref),
    retire: async (pr, how) => retireOf(fake, pr, how),
  };
}

function readsOf(fake: FakeReviewer): Pick<Reviewer, "listedPulls" | "settled" | "verdictFileOf" | "blockedOf"> {
  return {
    listedPulls: async () => [...new Set([...fake.live.keys()].map((held) => held.slice(0, held.lastIndexOf("@"))))],
    settled: async (ref) => fake.live.get(key(ref))?.turn ?? "gone",
    verdictFileOf: (ref) => fake.checkout.fileOf(ref),
    blockedOf: (ref) => fake.checkout.blockOf(ref),
  };
}

function requestsOf(fake: FakeReviewer): Pick<Reviewer, "repostVerdict" | "reprompt" | "unblock" | "progress" | "nudge"> {
  return {
    repostVerdict: async (ref, file) => repostOf(fake, ref, file),
    reprompt: async (ref, brief) => repromptOf(fake, ref, brief),
    unblock: fake.panes.unblock,
    progress: fake.stalls.progress,
    nudge: fake.stalls.nudge,
  };
}

function controlsOf(fake: FakeReviewer) {
  return {
    refuseWith: (reason: string | null): void => fake.setRefusal(reason),
    wrote: (ref: ReviewerRef, file: string | null): void => wroteTurn(fake, ref, file),
    wroteBlock: (ref: ReviewerRef, read: BlockedRead): void => { wroteTurn(fake, ref, null); fake.checkout.keepBlock(ref, read); },
    showing: fake.panes.showing,
    progressing: fake.stalls.progressing,
  };
}

function recordsOf(fake: FakeReviewer) {
  return {
    started: fake.started, briefs: fake.briefs, closed: fake.closed,
    retired: fake.retired, reposted: fake.reposted, reprompted: fake.reprompted,
  };
}

function stallRecordsOf(fake: FakeReviewer) {
  return { nudged: fake.stalls.nudged, startedHow: fake.stalls.startedHow, retiredHow: fake.stalls.retiredHow, unblocked: fake.panes.unblocked };
}

function refusalOf(fake: FakeReviewer): string | null {
  if (!fake.loaded) throw new Error("the reviewer is not loaded: load() runs before a pool with reviewers is made");
  return fake.refusal;
}

function startOf({ fake, ref, brief, how }: { fake: FakeReviewer; ref: ReviewerRef; brief: ReviewBrief | undefined; how: StartHow | undefined }): Awaited<ReturnType<Reviewer["start"]>> {
  if (fake.refusal !== null) return { refusal: fake.refusal };
  fake.started.push(ref);
  fake.stalls.startedHow.push(how);
  fake.briefs.push(brief);
  fake.live.set(key(ref), { label: `fake-reviewer-${fake.started.length}`, turn: "working" });
  return { label: fake.live.get(key(ref))!.label };
}

function closeOf(fake: FakeReviewer, ref: ReviewerRef): Awaited<ReturnType<Reviewer["close"]>> {
  const entry = fake.live.get(key(ref));
  if (entry === undefined) return { state: "gone" };
  if (entry.turn === "working") return { state: "busy" };
  fake.live.delete(key(ref));
  fake.closed.push(ref);
  return { state: "closed" };
}

function retireOf(fake: FakeReviewer, pr: string, how: RetireHow | undefined): Awaited<ReturnType<Reviewer["retire"]>> {
  fake.stalls.retiredHow.push(how);
  fake.checkout.forget(pr, fake.live);
  fake.retired.push(pr);
  return { retired: true, report: null };
}

function repostOf(fake: FakeReviewer, ref: ReviewerRef, file: string): Awaited<ReturnType<Reviewer["repostVerdict"]>> {
  fake.reposted.push({ ref, file });
  return fake.live.get(key(ref)) === undefined ? { refusal: `no reviewer for ${ref.pr}`, final: false } : { posted: true };
}

function repromptOf(fake: FakeReviewer, ref: ReviewerRef, brief: ReviewBrief | undefined): Awaited<ReturnType<Reviewer["reprompt"]>> {
  fake.reprompted.push(ref);
  fake.briefs.push(brief);
  return fake.live.get(key(ref)) === undefined ? { refusal: `no reviewer for ${ref.pr}` } : { prompted: true };
}

function wroteTurn(fake: FakeReviewer, ref: ReviewerRef, file: string | null): void {
  const entry = fake.live.get(key(ref));
  if (entry === undefined) throw new RangeError(`fake reviewer: none is live for ${key(ref)}`);
  entry.turn = "ended";
  fake.checkout.keep(ref, file);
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
    forget: (pr: string, live: Map<string, unknown>): void => { for (const held of [files, blocks, live]) [...held.keys()].forEach((each) => { if (each.startsWith(`${pr}@`)) held.delete(each); }); },
  };
}

/**
 * What each reviewer's pane shows, by `url@head`: the answer `unblock` gives (null for a reviewer that is not live), set by a test, and every ref it was asked about.
 * @param isLive says whether a reviewer is live, so that `unblock` answers null for one that is not
 */
function fakePanes(isLive: (ref: ReviewerRef) => boolean) {
  const dialogs = new Map<string, ReviewerDialog>();
  const unblocked: ReviewerRef[] = [];
  return {
    unblocked,
    unblock: async (ref: ReviewerRef): Promise<ReviewerDialog | null> => {
      unblocked.push(ref);
      return isLive(ref) ? (dialogs.get(key(ref)) ?? null) : null;
    },
    showing: (ref: ReviewerRef, dialog: ReviewerDialog | null): void => setDialog(dialogs, ref, dialog),
  };
}

function setDialog(dialogs: Map<string, ReviewerDialog>, ref: ReviewerRef, dialog: ReviewerDialog | null): void {
  if (dialog === null) dialogs.delete(key(ref));
  else dialogs.set(key(ref), dialog);
}

/**
 * A port a test wrote by hand, as a loaded reviewer that can start here (or, with `refusal`, one that cannot): a pool is given a `Reviewer`, and a test of one pool behaviour needs only the
 * port's answers, not the fake's record of what it did.
 * @param port the answers a test wrote by hand, which the reviewer gives in place of the fake's record
 * @param refusal the reason the reviewer refuses to start, or null when it starts
 */
export function reviewerOver(port: ReviewerPort, refusal: string | null = null): Reviewer {
  return { ...port, load: async () => undefined, refusal: () => refusal };
}
