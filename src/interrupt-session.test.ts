/** HEY-69: `interrupt:session liaison` sends Escape to a working liaison and to nothing else, over a recording herdr and a fixed roster. */

import assert from "node:assert/strict";
import { test } from "node:test";

import { interruptSession, main } from "./interrupt-session.ts";

const ESCAPE = ["--session", "org", "agent", "send-keys", "liaison", "esc"];

/** A liaison that is `status` is sent nothing, and the command says `outcome` and exits 0. */
function assertLeftAlone(status: string, outcome: string): void {
  const result = command(["liaison"], status);
  assert.equal(result.code, 0, status);
  assert.deepEqual(result.sent, [], status);
  assert.deepEqual(result.out, [`interrupt:session liaison: ${outcome}`]);
}

/** The command given `argv` exits 2, sends nothing and says `why`. */
function assertRefused(argv: string[], why: RegExp): void {
  const result = command(argv);
  assert.equal(result.code, 2, argv.join(" "));
  assert.deepEqual(result.sent, [], argv.join(" "));
  assert.match(result.err.join(""), why);
}

/** Runs the command with `argv` against a roster where the liaison is `status` (`null` leaves it off), and a herdr that throws `fails`. */
function command(argv: string[], status: string | null = "working", { fails }: { fails?: string; } = {}) {
  const sent: string[][] = [];
  const out: string[] = [];
  const err: string[] = [];
  const agents = () => [{ label: "ceo", status: "working" }, { label: "worker-1", status: "working" }, ...(status === null ? [] : [{ label: "liaison", status }])];
  const code = main(argv, {
    agents,
    run: (args) => { if (fails !== undefined) throw new Error(fails); sent.push(args); return ""; },
    out: (line) => out.push(line),
    err: (line) => err.push(line),
  });
  return { code, sent, out, err };
}

test("a working liaison is sent exactly Escape, and the command exits 0", () => {
  const result = command(["liaison"]);
  assert.equal(result.code, 0);
  assert.deepEqual(result.sent, [ESCAPE]);
  assert.deepEqual(result.out, ["interrupt:session liaison: interrupted"]);
});

test("an idle, done or blocked liaison is sent nothing and the command exits 0", () => {
  for (const [status, outcome] of [["idle", "not-working"], ["done", "not-working"], ["blocked", "blocked"]]) assertLeftAlone(status, outcome);
});

test("a liaison herdr cannot classify is a failure, not nothing to interrupt", () => {
  const result = command(["liaison"], "unknown");
  assert.equal(result.code, 1);
  assert.deepEqual(result.sent, []);
  assert.match(result.err.join(""), /failed .*unknown/);
});

test("a liaison herdr does not list is refused with 2", () => {
  const result = command(["liaison"], null);
  assert.equal(result.code, 2);
  assert.deepEqual(result.sent, []);
  assert.match(result.err.join(""), /absent/);
});

test("any other name is refused with 2 and sends nothing, even for a working seat", () => {
  for (const label of ["ceo", "worker-1", "--help"]) assertRefused([label], /refused/);
});

test("no name, or a second argument, is the usage with 2", () => {
  for (const argv of [[], ["liaison", "ceo"]]) assertRefused(argv, /usage: pnpm run interrupt:session liaison/);
});

test("a herdr that throws is a failure with 1, and the error is said", () => {
  const result = command(["liaison"], "working", { fails: "spawn herdr ENOENT" });
  assert.equal(result.code, 1);
  assert.match(result.err.join(""), /ENOENT/);
});

test("a roster herdr will not give is `failed`, never `absent`", () => {
  assert.equal(interruptSession({ label: "liaison", agents: () => null, run: () => "" }).outcome, "failed");
});
