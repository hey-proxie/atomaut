// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- `read` is a stub and `diagnostic` collects lines; nothing here spawns a process, reads the real tree or reaches a tracker.
/**
 * agent-org#902: A PROJECT CHOOSES, PER WAKE CLASS, A STANDING SEAT OR A ONE-SHOT RUN, AND EVERY DOUBT READS `seat`.
 *
 * POSITIVE CONTROL: `{ "answer-owed": "run" }` with a registry that holds that cause gives `run`. Without this case, "every doubt is seat" would
 * hold for a function that returns `seat` always.
 * NEGATIVE CONTROL: no file, an empty file, `{}`, malformed JSON, a value other than seat/run, a cause the file does not name and `run` for a cause the
 * registry does not hold each give `seat`, each as its own case, and a malformed file's diagnostic names the file and not what it held.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { seatModeOf, seatsPath } from "./seat-mode.ts";
import type { SeatModeDependencies, ReadFailure, RiggedSeats } from "./seat-mode.types.ts";

const PATH = "/project/.agent-org/seats.json";
const KNOWN = new Set(["answer-owed", "review-requested"]);

function assertNotAnObjectIsSeat(text: string): void {
  const rigged = dependencies(text);
  assert.equal(seatModeOf("answer-owed", rigged.deps), "seat", text);
  assert.equal(rigged.lines.length, 1, text);
  assert.ok(rigged.lines[0].includes(PATH), text);
}

function assertOtherValueKeepsItsOwn(value: unknown): void {
  const rigged = dependencies(JSON.stringify({ "answer-owed": value, "review-requested": "run" }));
  assert.equal(seatModeOf("answer-owed", rigged.deps), "seat", JSON.stringify(value));
  assert.equal(seatModeOf("review-requested", rigged.deps), "run", JSON.stringify(value));
  assert.equal(rigged.lines.length, 1, JSON.stringify(value));
  assert.ok(rigged.lines[0].includes(PATH));
  assert.ok(rigged.lines[0].includes("answer-owed"), "it names the cause the caller asked about");
}

/**
 * A deps whose file holds `text` (or is absent when `text` is null, or fails with `code`).
 *
 * @param text the file's text, null when the file is absent, or an error code to fail the read with
 * @param over the deps to replace in the default
 */
function dependencies(text: string | null | ReadFailure, over: Partial<SeatModeDependencies> = {}): RiggedSeats {
  const lines: string[] = [];
  const reads: string[] = [];
  const read = ((path: string) => {
    reads.push(path);
    if (text === null) throw Object.assign(new Error("no such file"), { code: "ENOENT" });
    if (typeof text !== "string") throw Object.assign(new Error("denied"), { code: text.code });
    return text;
  }) as unknown as SeatModeDependencies["read"];
  return { deps: { path: PATH, known: KNOWN, read, diagnostic: (line) => { lines.push(line); }, warned: new Set(), ...over }, lines, reads };
}

test("POSITIVE CONTROL: the file says run, the registry holds the cause: run", () => {
  const rigged = dependencies(JSON.stringify({ "answer-owed": "run" }));
  assert.equal(seatModeOf("answer-owed", rigged.deps), "run");
  assert.deepEqual(rigged.lines, []);
  assert.deepEqual(rigged.reads, [PATH]);
});

test("POSITIVE CONTROL: the choice is per cause, so a second cause is its own answer", () => {
  const rigged = dependencies(JSON.stringify({ "answer-owed": "run", "review-requested": "seat" }));
  assert.equal(seatModeOf("answer-owed", rigged.deps), "run");
  assert.equal(seatModeOf("review-requested", rigged.deps), "seat");
});

test("NEGATIVE CONTROL: no file is seat, and quietly", () => {
  const rigged = dependencies(null);
  assert.equal(seatModeOf("answer-owed", rigged.deps), "seat");
  assert.deepEqual(rigged.lines, []);
});

test("NEGATIVE CONTROL: an empty file is seat", () => {
  const rigged = dependencies("");
  assert.equal(seatModeOf("answer-owed", rigged.deps), "seat");
});

test("NEGATIVE CONTROL: `{}` is seat, and quietly: the project has not chosen", () => {
  const rigged = dependencies("{}");
  assert.equal(seatModeOf("answer-owed", rigged.deps), "seat");
  assert.deepEqual(rigged.lines, []);
});

test("NEGATIVE CONTROL: malformed JSON turns EVERY class to seat, and the line names the file and not what it held", () => {
  const secret = "{ \"answer-owed\": \"run\", TOKEN-hunter2";
  const rigged = dependencies(secret);
  assert.equal(seatModeOf("answer-owed", rigged.deps), "seat");
  assert.equal(seatModeOf("review-requested", rigged.deps), "seat");
  assert.equal(rigged.lines.length, 1, "said once per file, not once per call");
  assert.ok(rigged.lines[0].includes(PATH));
  assert.ok(!rigged.lines[0].includes("hunter2") && !rigged.lines[0].includes("answer-owed"), rigged.lines[0]);
});

test("NEGATIVE CONTROL: JSON that is not an object (array, string, null, number) is seat for every class", () => {
  for (const text of ["[\"run\"]", "\"run\"", "null", "7"]) {
    assertNotAnObjectIsSeat(text);
  }
});

test("NEGATIVE CONTROL: a file that exists and cannot be read is seat and says which file", () => {
  const rigged = dependencies({ code: "EACCES" });
  assert.equal(seatModeOf("answer-owed", rigged.deps), "seat");
  assert.equal(rigged.lines.length, 1);
  assert.ok(rigged.lines[0].includes(PATH));
});

test("NEGATIVE CONTROL: a value other than seat/run is seat for that cause, and its neighbour keeps its own value", () => {
  for (const value of ["Run", "RUN", "one-shot", "", true, 1, null, ["run"], { mode: "run" }]) {
    assertOtherValueKeepsItsOwn(value);
  }
});

test("NEGATIVE CONTROL: a cause the file does not name is seat", () => {
  const rigged = dependencies(JSON.stringify({ "review-requested": "run" }));
  assert.equal(seatModeOf("answer-owed", rigged.deps), "seat");
});

test("NEGATIVE CONTROL: `run` for a cause the registry does not hold is seat, and the file is not even read", () => {
  const rigged = dependencies(JSON.stringify({ "no-such-cause": "run" }));
  assert.equal(seatModeOf("no-such-cause", rigged.deps), "seat");
  assert.deepEqual(rigged.reads, []);
});

test("NEGATIVE CONTROL: an empty registry makes every cause seat, which is the state of the tree today", () => {
  const rigged = dependencies(JSON.stringify({ "answer-owed": "run" }), { known: new Map() });
  assert.equal(seatModeOf("answer-owed", rigged.deps), "seat");
});

test("NEGATIVE CONTROL: names that live on Object.prototype are not causes the file named", () => {
  const known = new Set(["constructor", "__proto__", "toString"]);
  const rigged = dependencies("{}", { known });
  for (const cause of known) assert.equal(seatModeOf(cause, rigged.deps), "seat", cause);
  const named = dependencies("{\"constructor\": \"run\"}", { known });
  assert.equal(seatModeOf("constructor", named.deps), "run");
});

test("the file is read at <project>/.agent-org/seats.json", () => {
  assert.equal(seatsPath("/project"), PATH);
});
