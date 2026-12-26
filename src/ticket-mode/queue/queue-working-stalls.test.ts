// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- pure transitions; nothing is read or spawned
/**
 * The working note of a running run: when it counts as stalled, when it waits on background work or on a person, and the first line of its dialog.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { runStatus, workingNote } from "../board-view/pull-status-and-notes.ts";
import { enqueue, BACKGROUND_GONE, BACKGROUND_GONE_MS, type Queue } from "./queue-entries-and-outcomes.ts";
import { finish, markRunning, markStarting, observe, noteWorking, watchWorking } from "./queue-transitions.ts";
import { requeueForUpdate } from "./queue-pins.ts";
import { declinedPrompt, toldDeclined } from "./queue-declined.ts";
import { emptyQueue } from "../queue-store/queue.ts";
import { choice, ticket } from "./queue-fixture.ts";

/** Ticket A started on a one-slot queue, running on worker w1 in pane w1:p1. */
const runningA = (): Queue => {
  const queued = enqueue(emptyQueue(1), [ticket("A")], { choice, now: 0 });
  const started = markStarting(queued, "A", { now: 1 });
  return markRunning(started, "A", { workspace: "w1", pane: "w1:p1" });
};

/** Ticket A running on w1, with a working note, "the roll is still running", kept at 50 and set at 1000. */
const workingA = () => noteWorking(runningA(), "A", { reason: "the roll is still running", at: 50, now: 1000 });

const firstEntry = (q: Queue) => q.entries[0];
const note = (q: Queue) => q.entries[0].working;
/** The run `A` of `q` as a watch of its idle clock with `background`, at `now`. */
const watchNote = (q: Queue, now: number, background: "live" | "none" | null = "live") => watchWorking(q, "A", { status: "idle", now, judged: null, stallMs: 30 * MINUTE, background });

test("A11-80: a working note keeps a running run running; only a newer one replaces it, and the outcome the run ends on drops it", () => {
  const running = runningA();
  const noted = noteWorking(running, "A", { reason: "the roll is still running", at: 50, now: 60 });
  assert.deepEqual([firstEntry(noted).phase, firstEntry(noted).working], ["running", { reason: "the roll is still running", at: 50, idleSince: 60 }]);
  assert.deepEqual(firstEntry(noteWorking(noted, "A", { reason: "again", at: 50, now: 99 })).working, firstEntry(noted).working, "the same file read again changes nothing");
  assert.deepEqual(firstEntry(noteWorking(noted, "A", { reason: "the second play is running", at: 70, now: 80 })).working, { reason: "the second play is running", at: 70, idleSince: 80 });
  const ended = finish(noted, "A", { outcome: { kind: "draft-pr", prs: [] }, now: 90 });
  assert.deepEqual([firstEntry(ended).phase, firstEntry(ended).working], ["finished", undefined], "the outcome it ended on replaces the note");
  assert.equal(firstEntry(noteWorking(ended, "A", { reason: "late", at: 95, now: 96 })).working, undefined, "a working outcome never touches a run that is not running");
});

test("A11-80: a working run idle with no newer outcome for the stall time is marked stalled, and working again clears the clock", () => {
  const running = runningA();
  const stall = 30 * 60_000;
  const noted = noteWorking(running, "A", { reason: "the roll is still running", at: 50, now: 1000 });
  assert.equal(note(watchWorking(noted, "A", { status: "idle", now: 1000 + stall - 1, judged: null, stallMs: stall }))?.stalled, undefined, "not yet");
  const stalled = watchWorking(noted, "A", { status: "idle", now: 1000 + stall, judged: null, stallMs: stall });
  assert.equal(note(stalled)?.stalled, true);
  assert.equal(stalled.entries[0].phase, "running", "a stall ends nothing");
  const woke = watchWorking(stalled, "A", { status: "working", now: 1000 + stall + 5, judged: null, stallMs: stall });
  assert.deepEqual(note(woke), { reason: "the roll is still running", at: 50 }, "its work woke it: no idle clock, no stall");
  assert.equal(note(watchWorking(woke, "A", { status: "idle", now: 1000 + stall + 10, judged: null, stallMs: stall }))?.idleSince, 1000 + stall + 10, "idle again starts the clock again");
  assert.deepEqual(watchWorking(running, "A", { status: "idle", now: 1e9, judged: null, stallMs: stall }), running, "a run with no note has no stall");
});

test("A11-85: an idle working run with no background work is stalled by background work gone once BACKGROUND_GONE_MS has passed, and resumed once", () => {
  const stall = 30 * 60_000;
  const noted = workingA();
  const none = (q: Queue, now: number) => watchWorking(q, "A", { status: "idle", now, judged: null, stallMs: stall, background: "none" });
  const first = none(noted, 1000);
  assert.deepEqual(note(first), { reason: "the roll is still running", at: 50, idleSince: 1000, noBackgroundSince: 1000 }, "the gone clock starts");
  assert.equal(note(none(first, 1000 + BACKGROUND_GONE_MS - 1))?.stalled, undefined, "not before the time");
  const gone = none(first, 1000 + BACKGROUND_GONE_MS);
  assert.deepEqual([note(gone)?.stalled, note(gone)?.stallReason, note(gone)?.resumed], [true, BACKGROUND_GONE, true], "stalled, and resumed");
  assert.equal(gone.entries[0].phase, "running", "a stall ends nothing");
  assert.equal(note(none(gone, 1000 + BACKGROUND_GONE_MS * 2))?.resumed, true, "still resumed, not again");
});

/** A run that wrote `working` naming the shell it waits on, and its note. */
const waitingOnShell = () => noteWorking(runningA(), "A", { reason: "the check is running", at: 50, now: 1000, wait: { waitingOn: "background shell b5005kl0z (npm run check:changed)" } });

const noteOfA = (q: Queue) => q.entries[0].working;

const readA = (q: Queue, now: number, background: "live" | "none" | "over" | null) => watchWorking(q, "A", { status: "idle", now, judged: null, stallMs: 30 * 60_000, background });

test("HEY-94: an undeclared wait is over once its transcript shows no background work for BACKGROUND_GONE_MS", () => {
  const first = readA(waitingOnShell(), 1000, "over");
  assert.deepEqual([noteOfA(first)?.waiting, noteOfA(first)?.stalled, noteOfA(first)?.noBackgroundSince], [true, undefined, 1000], "the gone clock starts, and the run is still waiting");
  const inside = readA(first, 1000 + BACKGROUND_GONE_MS - 1, "over");
  assert.deepEqual([noteOfA(inside)?.waiting, noteOfA(inside)?.stalled, noteOfA(inside)?.resumed], [true, undefined, undefined], "inside the grace: waiting, not stalled, not resumed");
  const gone = readA(inside, 1000 + BACKGROUND_GONE_MS, "over");
  assert.deepEqual([noteOfA(gone)?.waiting, noteOfA(gone)?.stalled, noteOfA(gone)?.stallReason, noteOfA(gone)?.resumed], [undefined, true, BACKGROUND_GONE, true], "POSITIVE: after the grace it is stalled, resumed, and no longer waiting");
  assert.equal(runStatus(gone.entries[0]), "working", "In progress, not Waiting");
  assert.equal(workingNote(gone.entries[0])?.text, "Stalled: background work gone since it said: the check is running", "and the card says so");
  assert.equal(gone.entries[0].phase, "running", "a stall ends nothing");
});

test("HEY-94: a run stalled by its transcript stays stalled and is not woken late, and work seen live again clears the stall", () => {
  const gone = readA(readA(waitingOnShell(), 1000, "over"), 1000 + BACKGROUND_GONE_MS, "over");
  const later = readA(gone, 1000 + BACKGROUND_GONE_MS * 10, "over");
  assert.deepEqual([noteOfA(later)?.waiting, noteOfA(later)?.stalled, noteOfA(later)?.woke], [undefined, true, undefined], "it stays stalled, with no late wake of its own");
  const live = readA(gone, 1000 + BACKGROUND_GONE_MS + 1, "live");
  assert.deepEqual([noteOfA(live)?.waiting, noteOfA(live)?.stalled, noteOfA(live)?.resumed], [true, undefined, undefined], "work seen live again clears the stall: the run waits on it");
});

test("HEY-94: CONTROL: a pane read of none, or no read at all, keeps an undeclared wait waiting until its deadline", () => {
  for (const pane of ["none", null] as const) {
    const control = readA(readA(waitingOnShell(), 1000, pane), 1000 + BACKGROUND_GONE_MS * 5, pane);
    assert.deepEqual([noteOfA(control)?.waiting, noteOfA(control)?.stalled], [true, undefined], `a pane read of ${pane}, as A11-236 has it`);
  }
});

test("A11-85: a shell or a Monitor on the pane clears the gone mark, and a pane that cannot be read changes nothing of it", () => {
  const running = runningA();
  const noted = noteWorking(running, "A", { reason: "the roll is still running", at: 50, now: 1000 });
  const started = watchWorking(noted, "A", { status: "idle", now: 1000, judged: null, stallMs: 30 * 60_000, background: "none" });
  const gone = watchWorking(started, "A", { status: "idle", now: 1000 + BACKGROUND_GONE_MS, judged: null, stallMs: 30 * 60_000, background: "none" });
  assert.equal(note(gone)?.stalled, true, "POSITIVE: the run is stalled before the live work is seen");
  const live = watchWorking(gone, "A", { status: "idle", now: 1000 + BACKGROUND_GONE_MS + 1, judged: null, stallMs: 30 * 60_000, background: "live" });
  assert.deepEqual(note(live), { reason: "the roll is still running", at: 50, idleSince: 1000, waiting: true }, "live work clears the stall, the gone clock and the resume, and the run is waiting on it");
  const unread = watchWorking(noted, "A", { status: "idle", now: 1000 + BACKGROUND_GONE_MS * 5, judged: null, stallMs: 30 * 60_000, background: null });
  assert.deepEqual(note(unread), { reason: "the roll is still running", at: 50, idleSince: 1000 }, "a pane that cannot be read: the idle clock alone");
});

test("A11-85: a newer working note keeps the resume, so the worker is not prompted twice, and working status clears the stall but not the resume", () => {
  const running = runningA();
  const started = watchWorking(noteWorking(running, "A", { reason: "first", at: 50, now: 1000 }), "A", { status: "idle", now: 1000, judged: null, stallMs: 30 * 60_000, background: "none" });
  const gone = watchWorking(started, "A", { status: "idle", now: 1000 + BACKGROUND_GONE_MS, judged: null, stallMs: 30 * 60_000, background: "none" });
  assert.equal(note(gone)?.resumed, true, "POSITIVE: resumed once the gone time has passed");
  const again = noteWorking(gone, "A", { reason: "second", at: 70, now: 2000 });
  assert.deepEqual(note(again), { reason: "second", at: 70, idleSince: 2000, resumed: true }, "the resume outlasts a newer note");
  const woke = watchWorking(gone, "A", { status: "working", now: 2001, judged: null, stallMs: 30 * 60_000, background: "none" });
  assert.deepEqual(note(woke), { reason: "first", at: 50, resumed: true }, "working clears the stall and the gone clock, and keeps the resume");
});

const MINUTE = 60_000;

const HOUR = 60 * MINUTE;

test("A11-236: an idle run whose pane shows live background work is waiting, not stalled, past the idle clock and up to the three-hour bound", () => {
  const stall = 30 * MINUTE;
  const noted = noteWorking(runningA(), "A", { reason: "two shells are running", at: 1000, now: 1000 });
  const idle = (now: number) => note(watchWorking(noted, "A", { status: "idle", now, judged: null, stallMs: stall, background: "live" }));
  assert.deepEqual([idle(1000 + 31 * MINUTE)?.waiting, idle(1000 + 31 * MINUTE)?.stalled], [true, undefined], "31 minutes idle with shells: waiting, not stalled");
  assert.deepEqual([idle(1000 + 3 * HOUR - 1)?.waiting, idle(1000 + 3 * HOUR - 1)?.stalled], [true, undefined], "just inside three hours: still waiting");
  const control = note(watchWorking(noted, "A", { status: "idle", now: 1000 + 31 * MINUTE, judged: null, stallMs: stall, background: null }));
  assert.deepEqual([control?.waiting, control?.stalled], [undefined, true], "CONTROL: the same idle time with an unreadable pane stalls, as it always did");
});

test("A11-236: past three hours with live work and no named job, the worker is woken once, and the run is stalled only after tickets.stallMinutes more idle, saying its background work was still running", () => {
  const noted = noteWorking(runningA(), "A", { reason: "two shells are running", at: 1000, now: 1000 });
  const late = watchWorking(noted, "A", { status: "idle", now: 1000 + 3 * HOUR, judged: null, stallMs: 30 * MINUTE, background: "live" }).entries[0].working;
  assert.deepEqual([late?.stalled, late?.waiting, late?.woke], [undefined, undefined, { at: 1000 + 3 * HOUR, why: "late" }], "at the bound: woken once, not stalled yet");
  const later = watchWorking(watchWorking(noted, "A", { status: "idle", now: 1000 + 3 * HOUR, judged: null, stallMs: 30 * MINUTE, background: "live" }), "A", { status: "idle", now: 1000 + 3 * HOUR + 30 * MINUTE, judged: null, stallMs: 30 * MINUTE, background: "live" }).entries[0].working;
  assert.deepEqual([later?.stalled, later?.woke], [true, { at: 1000 + 3 * HOUR, why: "late" }], "stalled once the grace has passed, and the wake is not set again");
  assert.equal(later?.stallReason, `waited past ${new Date(1000 + 3 * HOUR).toISOString()} with its background work still running`);
});

test("A11-236: a note that names a job is waiting inside its bound even with a pane that shows none, and the worker is prompted once, not stalled", () => {
  const noted = noteWorking(runningA(), "A", { reason: "the fleet capture runs", at: 1000, now: 1000, wait: { waitingOn: "the fleet capture on three boxes" } });
  const first = watchWorking(noted, "A", { status: "idle", now: 1000, judged: null, stallMs: 30 * MINUTE, background: "none" });
  const gone = watchWorking(first, "A", { status: "idle", now: 1000 + BACKGROUND_GONE_MS, judged: null, stallMs: 30 * MINUTE, background: "none" });
  assert.deepEqual([note(gone)?.waiting, note(gone)?.stalled, note(gone)?.resumed], [true, undefined, true], "waiting, not stalled, and resumed once");
  const hour = watchWorking(gone, "A", { status: "idle", now: 1000 + HOUR, judged: null, stallMs: 30 * MINUTE, background: "none" });
  assert.deepEqual([note(hour)?.waiting, note(hour)?.stalled], [true, undefined], "an hour in: the idle clock does not stall it");
  const unread = note(watchWorking(noted, "A", { status: "idle", now: 1000 + HOUR, judged: null, stallMs: 30 * MINUTE, background: null }));
  assert.deepEqual([unread?.waiting, unread?.stalled], [true, undefined], "an unreadable pane: the declared wait still counts");
});

test("A11-236: past its until, a run that named a job is woken once and then stalled after the grace, and the reason names the job and the deadline", () => {
  const until = Date.parse("2026-10-24T23:00:00Z");
  const at = until - 2 * HOUR;
  const noted = noteWorking(runningA(), "A", { reason: "the fleet capture runs", at, now: at, wait: { waitingOn: "the fleet capture on three boxes", until } });
  assert.equal(watchNote(noted, until - 1).entries[0].working?.waiting, true, "inside until");
  const expired = watchNote(noted, until);
  assert.deepEqual([expired.entries[0].working?.stalled, expired.entries[0].working?.waiting, expired.entries[0].working?.woke], [undefined, undefined, { at: until, why: "late" }], "at until: woken, not stalled");
  for (const background of ["live", null, "none"] as const) {
    const stalled = watchNote(watchNote(noted, until, background), until + 30 * MINUTE, background).entries[0].working;
    assert.equal(stalled?.stallReason, "waited past 2026-10-24T23:00:00.000Z on the fleet capture on three boxes", `stalled after the grace with a pane that reads ${background}`);
  }
});

test("A11-236: until replaces the three-hour default, longer or shorter, and a newer working note starts the bound again", () => {
  const stall = 30 * MINUTE;
  const longer = noteWorking(runningA(), "A", { reason: "r", at: 0, now: 0, wait: { waitingOn: "job", until: 5 * HOUR } });
  const at = (q: Queue, now: number) => watchWorking(q, "A", { status: "idle", now, judged: null, stallMs: stall, background: "live" }).entries[0].working;
  assert.deepEqual([at(longer, 4 * HOUR)?.waiting, at(longer, 4 * HOUR)?.stalled], [true, undefined], "an until five hours out: still waiting at four");
  const shorter = noteWorking(runningA(), "A", { reason: "r", at: 0, now: 0, wait: { waitingOn: "job", until: HOUR } });
  assert.deepEqual([at(shorter, HOUR)?.woke?.why, at(shorter, HOUR)?.waiting], ["late", undefined], "an until one hour out: the bound is passed at one hour, not three");
  const stalled = watchWorking(shorter, "A", { status: "idle", now: HOUR, judged: null, stallMs: stall, background: "live" });
  const renewed = noteWorking(stalled, "A", { reason: "still running", at: 2 * HOUR, now: 2 * HOUR, wait: { waitingOn: "job" } });
  assert.deepEqual([at(renewed, 4 * HOUR)?.waiting, at(renewed, 4 * HOUR)?.stalled], [true, undefined], "a newer outcome counts the three hours from its own time");
});

test("A11-236: an until at or before the outcome's own time is the bound as written: the worker is woken at its first idle tick, and the stall that follows names the job and that time", () => {
  const at = Date.parse("2026-10-25T08:00:00Z");
  const past = Date.parse("2026-01-01T12:00:00Z");
  const idle = (until: number, now: number) => watchWorking(noteWorking(runningA(), "A", { reason: "r", at, now: at, wait: { waitingOn: "job", until } }), "A", { status: "idle", now, judged: null, stallMs: 30 * MINUTE, background: "live" }).entries[0].working;
  assert.equal(idle(past, at + MINUTE)?.woke?.why, "late", "an until before the file: woken at once");
  const noted = noteWorking(runningA(), "A", { reason: "r", at, now: at, wait: { waitingOn: "job", until: past } });
  const watchedOnce = watchWorking(noted, "A", { status: "idle", now: at + MINUTE, judged: null, stallMs: 30 * MINUTE, background: "live" });
  const stalled = watchWorking(watchedOnce, "A", { status: "idle", now: at + MINUTE + 30 * MINUTE, judged: null, stallMs: 30 * MINUTE, background: "live" }).entries[0].working;
  assert.equal(stalled?.stallReason, "waited past 2026-01-01T12:00:00.000Z on job", "naming the job and the until it gave");
  assert.deepEqual([idle(at, at - 1)?.waiting, idle(at, at)?.woke?.why], [true, "late"], "an until equal to the file's time ends the wait at that time");
});

test("A11-236: working status clears waiting along with the idle clock and the stall, and a note without a job or live work takes the idle clock as before", () => {
  const noted = noteWorking(runningA(), "A", { reason: "r", at: 50, now: 1000, wait: { waitingOn: "job" } });
  const waiting = watchWorking(noted, "A", { status: "idle", now: 2000, judged: null, stallMs: 30 * MINUTE, background: "live" });
  assert.equal(waiting.entries[0].working?.waiting, true);
  const woke = watchWorking(waiting, "A", { status: "working", now: 3000, judged: null, stallMs: 30 * MINUTE, background: "live" }).entries[0].working;
  assert.deepEqual(woke, { reason: "r", at: 50, waitingOn: "job" }, "awake: no idle clock, no waiting");
  const plain = watchWorking(noteWorking(runningA(), "A", { reason: "r", at: 50, now: 1000 }), "A", { status: "idle", now: 1000 + 30 * MINUTE, judged: null, stallMs: 30 * MINUTE, background: "none" }).entries[0].working;
  assert.equal(plain?.stalled, true, "no job and no live work: the idle clock stalls it");
  assert.equal(plain?.waiting, undefined);
});

test("A11-174: a waiting run keeps the first line of its dialog, a run that stops waiting drops it, and a first line is ignored for a status that is not waiting", () => {
  const waiting = observe(runningA(), "A", { status: "blocked", prompt: "Which database should the migration use?" });
  assert.deepEqual([waiting.entries[0].waiting, waiting.entries[0].prompt], [true, "Which database should the migration use?"]);
  assert.equal(observe(waiting, "A", { status: "blocked" }).entries[0].prompt, undefined, "a pane with no readable dialog leaves no stale first line");
  assert.equal(observe(waiting, "A", { status: "working", prompt: "stale" }).entries[0].prompt, undefined);
});

test("A11-174: a declined safety prompt is counted, is not waiting, and is told once; the run's end and a requeue for an update drop it", () => {
  const prompt = { command: "rm -f $SC/*.done", warning: "Dangerous rm operation on possibly-empty variable path" };
  const waiting = observe(runningA(), "A", { status: "blocked", prompt: "Do you want to proceed?" });
  const declined = declinedPrompt(declinedPrompt(waiting, "A", { prompt, now: 10 }), "A", { prompt, now: 20 });
  assert.deepEqual(declined.entries[0].declined, { ...prompt, at: 20, count: 2, told: false });
  assert.deepEqual([declined.entries[0].waiting, declined.entries[0].prompt], [false, undefined]);
  assert.equal(toldDeclined(declined, "A").entries[0].declined?.told, true);
  assert.equal(finish(toldDeclined(declined, "A"), "A", { outcome: { kind: "no-outcome" }, now: 30 }).entries[0].declined, undefined);
  assert.equal(requeueForUpdate(declined, "A", { target: "v1", now: 40 }).entries[0].declined, undefined);
});
