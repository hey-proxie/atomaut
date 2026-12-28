/**
 * The host file's migrations in `update-tool` (HEY-475): git, the program's start and the service manager are stand-ins. The real ones are in `host-file-migration.e2e.test.ts`.
 * FIRST: the import of `host-units-project.ts` below makes the tool a project, which `update-tool.ts` resolves at import.
 */
import { PROJECT_ROOT } from "../packaging/host-units-project.ts";

import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { moveAndRestart } from "../update-tool-program.ts";
import { restoringHostName } from "./host-file-migration.test.support.ts";
import type { CheckoutCase, Ending, SaidLines, StartProgram } from "./host-file-migration.types.ts";

test("HEY-475: the migration runs after the checkout and before the restarts, as the checkout's own program", async () => {
  const { events, starts, program, said } = await updated({ ending: { stdout: "moved the file\n", stderr: "a warning\n" } });
  assert.deepEqual([...new Set(events)], ["checkout", "migrate", "restart"]);
  assert.deepEqual(starts.map(([file, commandArguments]) => [file, commandArguments]), [[process.execPath, [program]]]);
  assert.ok(said.log.includes("moved the file"), said.log.join("\n"));
  assert.deepEqual(said.error, ["a warning"]);
  assert.ok(said.log.some((line) => line.startsWith("restarted ")), "the restart lines go to the same place");
});

test("HEY-475: it runs when the checkout did not move, and nothing is restarted", async () => {
  const { events } = await updated({ moves: false });
  assert.deepEqual(events, ["checkout", "migrate"]);
});

test("HEY-475: a release without the program is skipped without a word, and the units still restart", async () => {
  const { events, said } = await updated({ hasProgram: false });
  assert.deepEqual([...new Set(events)], ["checkout", "restart"]);
  assert.deepEqual(said.error, []);
});

test("HEY-475: a failing program is said with how it ended, and the units still restart", async () => {
  const endings: [Ending, RegExp][] = [
    [{ status: 3, stderr: "boom\n" }, /was not migrated, because .*migrate-host-file\.ts exited 3; the next update tries again/],
    [{ status: null, signal: "SIGTERM" }, /was ended by SIGTERM/],
    [{ status: null, stdout: null as never, stderr: null as never }, /could not start/],
  ];
  await Promise.all(endings.map(([ending, expected]) => assertEndingSaid(ending, expected)));
});

async function assertEndingSaid(ending: Ending, expected: RegExp): Promise<void> {
  const { events, said } = await updated({ ending });
  assert.deepEqual([...new Set(events)], ["checkout", "migrate", "restart"]);
  assert.match(said.error.at(-1) ?? "", expected);
  assert.ok(!said.log.includes("null"), "a program with no output prints none");
}

/** A checkout for `moveAndRestart`, which the release `moves` or not, `hasProgram` or not, with the program's `ending`: what happened in order, what was said, and how the program was started. */
async function updated({ moves = true, hasProgram = true, ending = {} }: CheckoutCase = {}) {
  const root = temporaryDirectory("update-tool-migration-");
  mkdirSync(join(root, ".git"));
  const program = join(root, "src", "install", "migration", "migrate-host-file.ts");
  if (hasProgram) {
    mkdirSync(join(program, ".."), { recursive: true });
    writeFileSync(program, "");
  }
  const events: string[] = [];
  const said: SaidLines = { log: [], error: [] };
  const starts: Parameters<StartProgram>[] = [];
  let head = "old";
  const run = (commandArguments: string[]) => {
    if (commandArguments[0] === "tag") return "v1.0.0\n";
    if (commandArguments[0] === "rev-parse") return `${head}\n`;
    if (commandArguments[0] !== "checkout") return "";
    events.push("checkout");
    if (moves) head = "new";
    return "";
  };
  const start: StartProgram = (...call) => {
    events.push("migrate");
    starts.push(call);
    return { status: 0, signal: null, stdout: "", stderr: "", ...ending };
  };
  const out = { log: (line: string) => { said.log.push(line); }, error: (line: string) => { said.error.push(line); } };
  await moveAndRestart(root, { run, start, out, exec: () => { events.push("restart"); } });
  return { root, program, events, said, starts };
}

test("HEY-475: the program is given the host file the mover reads, also when ATOMAUT_HOST is unset, and it may not hang the tick", async () => {
  const { starts } = await restoringHostName(() => {
    delete process.env.ATOMAUT_HOST;
    return updated();
  });
  const options = starts[0]?.[2];
  assert.equal(options?.env?.ATOMAUT_HOST, join(PROJECT_ROOT, ".agent-org", "host.json"));
  assert.equal(options?.timeout, 60_000);
  assert.equal(options?.encoding, "utf8");
  assert.equal(options?.env?.PATH, process.env.PATH, "the program keeps the mover's environment");
});
