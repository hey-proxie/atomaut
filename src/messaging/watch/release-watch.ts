import { existsSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ListenOptions } from "../providers/provider-contract.types.ts";
import type { AskEvery, BooleanQuestion, ErrorWithCode, NoteCheck, RestartNote, RestartNoteFields, StartedRelease, Watched, Watching } from "./release-watch.types.ts";

/**
 * A listener restarts itself onto a new release at a quiet moment, so an update never cuts a spoken conversation (2026-12-17: the update's restart of the listener
 * cut the owner off mid-sentence, and the conversation's awake state was lost with it). The note a listener that restarts itself keeps beside its lock: the updater reads it and leaves the restart to the listener. */
export const RESTART_NOTE_FILE = "listener-restarts-itself.json";
/** How often the note is written again while the listener runs. */
export const NOTE_EVERY_MS = 30_000;
/** A note older than this is a listener that stopped writing it: the updater restarts that one itself. */
export const NOTE_FRESH_MS = 3 * NOTE_EVERY_MS;
/** The link an install in version folders runs through. */
const CURRENT = "current";
/** How often, at most, a quiet listener asks whether its release was replaced: each ask reads the `current` link. */
export const CHECK_EVERY_MS = 5_000;

/**
 * Runs `provider`'s inbound loop with `options`, and for a provider that restarts itself, `watching` the release: the loop is asked at each quiet moment whether
 * `current` moved, and when it ends for that this THROWS {@link RESTARTING_FOR_RELEASE}, a failure, so launchd starts the listener again on the new release.
 */
export async function listenUntilReplaced(provider: Watched, options: ListenOptions, watching: Watching): Promise<void> {
  const watch = watchRelease(provider, watching);
  // eslint-disable-next-line unicorn/prefer-await -- the stop runs only when there is a loop to stop, as before
  await provider.listen?.({ ...options, endWhenQuiet: watch.replaced }).finally(watch.stop);
  if (watch.replaced()) throw new Error(RESTARTING_FOR_RELEASE);
}

/** What the listener says when it ends at a quiet moment because `current` names a new release: the exit is a failure, so launchd starts it again on that release. */
export const RESTARTING_FOR_RELEASE = "atomaut moved to a new release; the listener ends at this quiet moment and starts again on it";

/**
 * For a `provider` that declares `restartsWhenQuiet`: the note in `state` that tells the updater to leave the restart to the listener, written now and then every
 * {@link NOTE_EVERY_MS} by the clock `now`, and the question the provider asks at each quiet moment. Any other provider gets no note and is never asked. `started`
 * is what this process was started as.
 * @param provider the listening provider
 */
function watchRelease(provider: Watched, { state, now, started }: Watching) {
  if (provider.capabilities.restartsWhenQuiet !== true) return { replaced: () => false, stop: () => {} };
  const note = () => writeRestartNote(state, { pid: process.pid, at: now(), root: started.loaded });
  note();
  const timer = setInterval(note, NOTE_EVERY_MS);
  timer.unref();
  const replaced = atMostEvery(() => isReleaseReplaced(started), { every: CHECK_EVERY_MS, now });
  return { replaced, stop: () => { clearInterval(timer); clearRestartNote(state); } };
}

/** The root of the release a module at `moduleUrl` (two folders under it) was loaded from. */
export function loadedRoot(moduleUrl: string): string {
  return resolve(dirname(fileURLToPath(moduleUrl)), "..", "..");
}

/**
 * Whether the release `current` names is no longer the one this process loaded: `entry` is the path it was started with (`<tool>/current/src/bin.ts`, the link
 * unresolved), `loaded` the resolved root of its own modules. A process not started through a `current` link (a checkout, a test runner) is never replaced.
 */
export function isReleaseReplaced({ entry, loaded }: StartedRelease): boolean {
  if (entry === undefined) return false;
  const started = resolve(dirname(entry), "..");
  if (basename(started) !== CURRENT || !existsSync(started)) return false;
  return realpathSync(started) !== realpathSync(loaded);
}

/** `isTrueNow`, asked at most once each `every` ms by the clock `now`; in between, its last answer. */
export function atMostEvery(isTrueNow: BooleanQuestion, { every, now }: AskEvery): BooleanQuestion {
  let [askedAt, answer] = [-Infinity, false];
  return () => {
    if (now() - askedAt < every) return answer;
    [askedAt, answer] = [now(), isTrueNow()];
    return answer;
  };
}

/** Writes the note in `state` for the process `pid` at the time `at`, running the release at `root`. */
export function writeRestartNote(state: string, { pid, at, root }: RestartNote): void {
  writeFileSync(join(state, RESTART_NOTE_FILE), `${JSON.stringify({ pid, at, root })}\n`);
}

/** Removes the note in `state`: the listener is ending, and the updater restarts the next one until it writes its own. */
export function clearRestartNote(state: string): void {
  rmSync(join(state, RESTART_NOTE_FILE), { force: true });
}

/**
 * Whether the note in `state` is fresh, names a running process and the release it runs, by `checking`'s clock and liveness: then the listener restarts
 * itself, and the updater leaves it. A note without its release, from a listener started before notes named one, is restarted by the updater: the update could
 * not tell which release to keep for it.
 */
export function restartsItself(state: string, checking: NoteCheck): boolean {
  return listenerRelease(state, checking) !== null;
}

/**
 * The release a listener that restarts itself is still running, from its note in `state`, or null when `checking` finds no live note. The updater keeps that
 * release until the listener has moved off it: removing it would leave the listener without the modules it loads as it goes.
 */
export function listenerRelease(state: string, checking: NoteCheck): string | null {
  const root = liveNote(state, checking)?.root;
  return typeof root === "string" ? root : null;
}

/** The note in `state`, when it is fresh at `now` and names a process `alive` says is running; otherwise null. */
function liveNote(state: string, { now, alive }: NoteCheck): RestartNoteFields | null {
  const note = readNote(state);
  const isFresh = note !== null && typeof note.at === "number" && now - note.at < NOTE_FRESH_MS;
  return isFresh && typeof note.pid === "number" && alive(note.pid) ? note : null;
}

/** The note in `state` as written, or null when there is none or it does not parse. */
function readNote(state: string): RestartNoteFields | null {
  try {
    return JSON.parse(readFileSync(join(state, RESTART_NOTE_FILE), "utf8")) as RestartNoteFields;
  } catch {
    return null;
  }
}

/** Whether the process `pid` is running. */
export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as ErrorWithCode).code === "EPERM";
  }
}
