// @ts-check
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SpeechQueue, STALE_AFTER_MS } from "./queue.ts";

const scratch = mkdtempSync(join(tmpdir(), "voice-queue-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
const counter = { next: 0 };

/**
 * A string order by code units, as `sort` orders strings, for `toSorted`.
 * @param first the string that sorts first, if it does
 * @param second the string it is compared with
 */
const byCodeUnits = (first: string, second: string): number => (first < second ? -1 : Number(first > second));

/** The keys of the JSON object in the file at `path`, sorted. */
function keysOf(path: string): string[] {
  return Object.keys(JSON.parse(readFileSync(path, "utf8"))).toSorted(byCodeUnits);
}

function queues() {
  const directory = join(scratch, `queue-${counter.next++}`);
  const dead = new Set<number>();
  const clock = { now: 1_000 };
  const open = (pid: number) => new SpeechQueue({ directory, pid, now: () => clock.now, isAlive: (other) => !dead.has(other) });
  return { directory, clock, dead, first: open(11), second: open(22) };
}

test("sends of two processes speak in the order they arrived", () => {
  const { first, second } = queues();
  const earlier = first.claim();
  const later = second.claim();
  assert.deepEqual([earlier.isHead(), later.isHead(), second.isBusy()], [true, false, true]);
  earlier.release();
  assert.equal(later.isHead(), true);
  later.release();
  assert.equal(first.isBusy(), false);
});

test("the files are the user's alone and hold no text", () => {
  const { directory, first } = queues();
  const claim = first.claim();
  claim.playing(99);
  const files = readdirSync(directory);
  assert.equal(files.length, 2);
  for (const file of files) {
    assert.equal(statSync(join(directory, file)).mode & 0o777, 0o600);
    assert.deepEqual(keysOf(join(directory, file)), file === "player.json" ? ["pid", "ticket"] : ["at", "id", "pid"]);
  }
});

test("a ticket whose process is gone, or that is older than any send lives, does not hold the queue", () => {
  const { first, second, dead, clock } = queues();
  first.claim();
  const waiting = second.claim();
  assert.equal(waiting.isHead(), false);
  dead.add(11);
  assert.equal(waiting.isHead(), true);
  clock.now += STALE_AFTER_MS;
  assert.equal(second.isBusy(), false);
});

test("a player that outlives its sender still plays: the microphone is told, and a stop can still kill it", () => {
  const { first, second, dead } = queues();
  const claim = first.claim();
  claim.playing(99);
  dead.add(11);
  assert.deepEqual([second.isPlaying(), second.isBusy()], [true, true]);
  assert.equal(second.clear()?.pid, 99);
});

test("once a dead sender's player has ended too, its ticket is gone and so is the reply file it left", () => {
  const { first, second, dead } = queues();
  const directory = join(scratch, "agent-org-voice-orphan");
  mkdirSync(directory);
  writeFileSync(join(directory, "reply.wav"), "sound");
  const claim = first.claim();
  claim.playing(99, join(directory, "reply.wav"));
  dead.add(11).add(99);
  assert.equal(second.isBusy(), false);
  assert.equal(existsSync(directory), false);
});

test("something plays only once a live ticket's player is recorded, and release forgets it", () => {
  const { first, second } = queues();
  const claim = first.claim();
  assert.deepEqual([second.isBusy(), second.isPlaying()], [true, false]);
  claim.playing(99);
  assert.equal(second.isPlaying(), true);
  claim.release();
  assert.equal(second.isPlaying(), false);
});

test("clear cuts every send, waiting ones too, and names the player to kill", () => {
  const { first, second } = queues();
  const playing = first.claim();
  const waiting = first.claim();
  playing.playing(99, "/some/file");
  const player = second.clear();
  assert.deepEqual([player?.pid, player?.file], [99, "/some/file"]);
  assert.deepEqual([playing.isCurrent(), waiting.isCurrent(), second.isBusy()], [false, false, false]);
  assert.equal(second.clear(), null, "a player of no live ticket is nobody's to kill: its pid may be another program by now");
});

test("a new send after a clear is not taken for the one that was cut", () => {
  const { first, second } = queues();
  const cut = first.claim();
  second.clear();
  const fresh = second.claim();
  assert.deepEqual([cut.isCurrent(), fresh.isCurrent()], [false, true]);
  cut.release();
  assert.equal(fresh.isCurrent(), true, "releasing the cut send leaves the new one, whose number it had");
});

test("HEY-72: a sound the voice helper plays is on record with its sender's pid and no file, and clear names it as the helper's, so that it is stopped by telling the helper", () => {
  const { directory, first, second } = queues();
  const claim = first.claim();
  claim.playingInHelper(77);
  const onRecord = JSON.parse(readFileSync(join(directory, "player.json"), "utf8")) as Record<string, unknown>;
  assert.deepEqual([Object.keys(onRecord).toSorted(byCodeUnits), onRecord.pid, onRecord.helper, second.isPlaying()], [["helper", "pid", "ticket"], 77, true, true]);
  const player = second.clear();
  assert.deepEqual([player?.helper, player?.pid, player?.file], [true, 77, undefined]);
  assert.equal(second.isPlaying(), false);
});
