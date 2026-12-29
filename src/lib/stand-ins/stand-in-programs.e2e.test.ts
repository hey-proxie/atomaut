/** The same call made to a real small program and to the stand-in, compared field by field, so that what a unit test is answered is what a program would have said. */
import assert from "node:assert/strict";
import { execFile, execFileSync, spawnSync } from "node:child_process";
import { after, test } from "node:test";
import { promisify } from "node:util";

import { thrownFields } from "../thrown.ts";
import type { Attempt, CallbackStart, Outcome } from "./stand-in-programs.e2e.test.types.ts";
import { answeringPrograms, standInForFile } from "./stand-in-programs.test.support.ts";
import type { Said, StandIn } from "./stand-in-programs.test.support.types.ts";

const FAILS = ["-e", 'process.stdout.write("out"); process.stderr.write("err"); process.exitCode = 3;'];
const WORKS = ["-e", 'process.stdout.write("out");'];
const HANGS = ["-e", "setTimeout(() => {}, 30000);"];
const LIMIT_MS = 1000;

const FAILED: Said = { status: 3, stdout: "out", stderr: "err" };
const WORKED: Said = { stdout: "out" };
const NOT_FOUND: Said = { error: "ENOENT" };
const TIMED_OUT: Said = { error: "ETIMEDOUT" };

const typed = (value: unknown) => (Buffer.isBuffer(value) ? { buffer: value.toString() } : value);

/** `call` made for real and made to a stand-in that says `said`: the two outcomes are one. */
async function assertAlike(call: Attempt, said: Said): Promise<void> {
  const real = await outcome(call);
  const stoodIn: StandIn = () => said;
  assert.deepEqual(await answeringPrograms(stoodIn, () => outcome(call)), real);
}

async function outcome(call: Attempt): Promise<unknown> {
  try {
    const returned = await call();
    return typeof returned === "object" && !Buffer.isBuffer(returned) ? read(returned) : typed(returned);
  } catch (error) {
    return { thrown: read(error) };
  }
}

const NO_OUTCOME: Outcome = {};

const isOutcome = (got: unknown): got is Outcome => typeof got === "object" && got !== null;

/** The fields of a result or a thrown error that the product reads, taken from `got`. */
function read(got: unknown) {
  const { status, signal, code, killed, stdout, stderr, message, error } = isOutcome(got) ? got : NO_OUTCOME;
  return { status, signal, code, killed, stdout: typed(stdout), stderr: typed(stderr), message, ...(error && { error: { code: error.code, message: error.message } }) };
}

/** What `start` hands its callback, as one value. */
const calledBack = (start: CallbackStart) => () => new Promise((resolve) => {
  start((error, stdout, stderr) => resolve({ code: thrownFields(error).code, killed: thrownFields(error).killed, message: thrownFields(error).message, stdout, stderr }));
});

test("spawnSync: a failing exit with and without an encoding, a program that is not there, and one that outlives its time limit", async () => {
  await assertAlike(() => spawnSync("node", FAILS), FAILED);
  await assertAlike(() => spawnSync("node", FAILS, { encoding: "utf8" }), FAILED);
  await assertAlike(() => spawnSync("no-such-program-here", [], { encoding: "utf8" }), NOT_FOUND);
  await assertAlike(() => spawnSync("node", HANGS, { encoding: "utf8", timeout: LIMIT_MS }), TIMED_OUT);
});

test("execFileSync: what it returns, and what it throws for a failing exit, a missing program and a time limit", async () => {
  await assertAlike(() => execFileSync("node", WORKS), WORKED);
  await assertAlike(() => execFileSync("node", FAILS, { encoding: "utf8", stdio: "pipe" }), FAILED);
  await assertAlike(() => execFileSync("no-such-program-here", [], { stdio: "pipe" }), NOT_FOUND);
  await assertAlike(() => execFileSync("node", HANGS, { stdio: "pipe", timeout: LIMIT_MS }), TIMED_OUT);
});

test("execFile and its promisified form: a failing exit, a missing program, a time limit, and what a success resolves to", async () => {
  await assertAlike(calledBack((done) => execFile("node", FAILS, done)), FAILED);
  await assertAlike(calledBack((done) => execFile("no-such-program-here", [], done)), NOT_FOUND);
  await assertAlike(() => promisify(execFile)("node", HANGS, { timeout: LIMIT_MS }), TIMED_OUT);
  await assertAlike(() => promisify(execFile)("node", WORKS), WORKED);
});

test("standInForFile: a program named as started runs, by its path too, and every other one is answered", async () => {
  const restore = standInForFile(() => ({ stdout: "stood in" }), ["node"]);
  after(restore);
  assert.equal(execFileSync(process.execPath, WORKS, { encoding: "utf8" }), "out");
  assert.equal(execFileSync("no-such-program-here", WORKS, { encoding: "utf8" }), "stood in");
  assert.deepEqual(await promisify(execFile)("node", WORKS), { stdout: "out", stderr: "" });
  assert.deepEqual(await promisify(execFile)("no-such-program-here", WORKS), { stdout: "stood in", stderr: "" });
});
