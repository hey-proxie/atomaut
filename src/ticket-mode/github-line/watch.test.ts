/** HEY-690: the watch reads each organisation of the host's clones when it is due, keeps what it read, and judges the holds */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { boardLogOf } from "../board-log/board-log-capture.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { poolWorkSettled } from "../pool-settle/pool-settled-fixture.ts";
import { lineAt, MIN } from "./line.test.support.ts";
import type { GithubLine } from "./line.types.ts";
import { githubLinePath, readGithubLine } from "./state.ts";
import { READ_EVERY_MS } from "./watch.ts";

const repositoriesOf = (line: GithubLine | undefined) => line?.repositories;
const holdingOf = (line: GithubLine | undefined) => line?.organisations.a11ign?.isHolding;

/** A pool with three clones, of two organisations, over a fake host and a clock the test moves. */
function watched() {
  const clock = { now: 1000 * MIN };
  const codeHost = createFakeCodeHost();
  const clones = { one: temporaryDirectory("clone-one-"), two: temporaryDirectory("clone-two-"), other: temporaryDirectory("clone-other-") };
  const origins: Record<string, string> = { [clones.one]: "https://github.com/A11ign/one.git", [clones.two]: "git@github.com:a11ign/two", [clones.other]: "https://github.com/hey/other" };
  const made = poolFixture({ keys: [], clones, now: () => clock.now });
  const hostFile = join(temporaryDirectory("host-file-"), "host.json");
  const configure = (tickets: Record<string, unknown>) => writeFileSync(hostFile, JSON.stringify({ tickets }));
  configure({});
  const pool = made.restart({ codeHost, hostFile, originRun: async (path: string) => ({ status: 0, stdout: origins[path] }) });
  const readings = (): string[] => codeHost.calls.filter((call) => call.startsWith("readJobLine"));
  const pass = async (minutesOn = 0): Promise<string> => {
    clock.now += minutesOn * MIN;
    const said = await boardLogOf(async () => { await pool.keepRunsCapped(); await poolWorkSettled(); });
    return said.join("");
  };
  const line = () => readGithubLine(made.settings.stateDir);
  const set = (organisation: string, waited: readonly number[] | null, inMinutes = 0) => codeHost.jobLines.set(organisation, waited === null ? null : lineAt(clock.now + inMinutes * MIN, waited));
  const blockStateFile = () => mkdirSync(githubLinePath(made.settings.stateDir), { recursive: true });
  return { codeHost, pass, line, set, readings, configure, blockStateFile };
}

test("HEY-690: each organisation is read once in five minutes, and the state names each clone's repository", async () => {
  const run = watched();
  run.set("a11ign", [1]);
  const said = await run.pass();
  assert.doesNotMatch(said, /could not be watched/);
  await run.pass(4);
  assert.deepEqual(run.readings(), ["readJobLine a11ign", "readJobLine hey"]);
  assert.deepEqual(repositoriesOf(await run.line()), { one: "a11ign/one", two: "a11ign/two", other: "hey/other" });
  await run.pass(READ_EVERY_MS / MIN - 4);
  assert.equal(run.readings().length, 4);
});

test("HEY-690: the log says once that a hold began, once that it ended, and once that reading began to fail", async () => {
  const run = watched();
  run.set("hey", []);
  run.set("a11ign", [20, 20]);
  assert.match(await run.pass(), /new tickets are held: GitHub a11ign: 20 jobs running, 2 waiting/);
  run.set("a11ign", [25, 25], 5);
  assert.doesNotMatch(await run.pass(5), /new tickets are/);
  run.set("a11ign", null);
  assert.match(await run.pass(5), /could not be read: GitHub a11ign: not read since/);
  assert.equal(holdingOf(await run.line()), true);
  assert.doesNotMatch(await run.pass(5), /could not be read: GitHub a11ign/);
  run.set("a11ign", [1, 1], 5);
  assert.match(await run.pass(5), /new tickets are no longer held: GitHub a11ign/);
  assert.equal(holdingOf(await run.line()), undefined);
});

test("HEY-690: a threshold of 0 written while the board runs ends the hold at the next minute, without a reading", async () => {
  const run = watched();
  run.set("a11ign", [20, 20]);
  await run.pass();
  run.configure({ githubLineMinutes: 0 });
  await run.pass(1);
  assert.equal(holdingOf(await run.line()), undefined);
  assert.equal(run.readings().length, 2);
});

test("HEY-690: a watch that cannot keep what it read says so, and fails no cap", async () => {
  const run = watched();
  run.blockStateFile();
  assert.match(await run.pass(), /the line for GitHub's jobs could not be watched: /);
});
