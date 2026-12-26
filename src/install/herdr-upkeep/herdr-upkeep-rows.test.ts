// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the upkeep runs on a stand-in herdr; the child process has spies for herdr, git, bun, systemctl, launchctl and the network, so nothing real is reached
/** HEY-29: `herdr-upkeep:rows` writes doctor's herdr plugin row for the Mac's recorded state, before and after upkeep, from any host, without changing it (A11-287's After-merge check). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { RUN_ROOT_ENV } from "../../test-host/private-temporary.ts";
import { tree, writeSpy } from "../../lib/stand-ins/spy-fixture.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { toolVerdict } from "../../ticket-mode/hook.ts";
import { NEW_ID, pluginsJson, REPO } from "./herdr-upkeep-fixture.ts";
import type { Start } from "./herdr-upkeep-fixture.types.ts";
import type { MainOutcome } from "./herdr-upkeep-rows.types.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { main } from "./herdr-upkeep-rows.ts";

const BIN = fileURLToPath(new URL("../../bin.ts", import.meta.url));
const BEFORE = "herdr-plugin-row-before.txt";
const AFTER = "herdr-plugin-row-after.txt";
const RUN = "herdr-upkeep-run.txt";
const SPIED = ["herdr", "git", "bun", "systemctl", "launchctl"] as const;
const CHILD_LIMIT_MS = 30_000;
const USAGE = "usage: atomaut herdr-upkeep:rows <dir>";
const WEB = "herdr plugin devswha/herdr-web-ui";

/** The lines of each of the three files a run with the Mac's recorded state writes. */
function writtenByMain() {
  const { out } = scratchMachine();
  assert.equal(mainFor([out]).code, 0);
  const linesOf = (file: string) => readFileSync(join(out, file), "utf8").trimEnd().split("\n");
  return { before: linesOf(BEFORE), after: linesOf(AFTER), run: linesOf(RUN) };
}

/**
 * A scratch machine for the command's own process: a host HOME holding a herdr `plugins.json` at v0.4.18 (NOT the Mac's, so a command that read the host would show another row) and a host file, an empty
 * TMPDIR, a PATH whose first folder holds a spy for each program, and a network spy in every node process.
 */
function scratchMachine() {
  const root = temporaryDirectory("herdr-upkeep-rows-");
  const [home, temporary, spies] = ["home", "tmp", "spies"].map((name) => join(root, name));
  const [spyLog, preload] = [join(root, "spy-calls.log"), join(root, "network-spy.mjs")];
  for (const directory of [home, temporary, spies, join(home, ".config", "herdr"), join(home, ".atomaut")]) mkdirSync(directory, { recursive: true });
  writeFileSync(join(home, ".config", "herdr", "plugins.json"), pluginsJson("v0.4.18"));
  writeFileSync(join(home, ".atomaut", "host.json"), "{}\n");
  writeFileSync(spyLog, "");
  writeFileSync(preload, networkSpy(spyLog));
  for (const name of SPIED) writeSpy(join(spies, name), name, spyLog);
  const environment = { HOME: home, TMPDIR: temporary, PATH: `${spies}:/usr/bin:/bin`, LANG: "C", [RUN_ROOT_ENV]: process.env[RUN_ROOT_ENV], NODE_OPTIONS: `--import=${pathToFileURL(preload).href}` };
  const node = (...arguments_: string[]) => spawnSync(process.execPath, arguments_, { env: environment, encoding: "utf8", timeout: CHILD_LIMIT_MS });
  const run = (...arguments_: string[]) => node(BIN, "herdr-upkeep:rows", ...arguments_);
  const spyCalls = () => readFileSync(spyLog, "utf8").split("\n").filter((line) => line !== "");
  return { root, home, tmp: temporary, spyLog, env: environment, node, run, spyCalls, out: join(root, "out") };
}

/** A module each node process loads first: it records every `fetch` and every socket connection in `log`, and refuses it, so none leaves the machine. */
const networkSpy = (log: string): string => String.raw`
import { appendFileSync } from "node:fs";
import net from "node:net";
const refuse = (what) => {
  appendFileSync(${JSON.stringify(log)}, what + "\n");
  throw new Error("the network spy refuses " + what);
};
globalThis.fetch = async (url) => refuse("fetch " + url);
net.Socket.prototype.connect = () => refuse("connect");
`;

/** What `main` says and returns for `argv`, with `start` laid over the Mac's recorded state. */
function mainFor(argv: string[], start?: Start): MainOutcome {
  const said: string[] = [];
  const code = main(argv, { out: { log: (line: string) => { said.push(line); }, error: (line: string) => { said.push(line); } }, start });
  return { code, said };
}

/** Asserts that the program and network spies of the scratch `machine` record a call, so an empty log after a run means no call was made. */
function assertSpiesRecord(machine: ReturnType<typeof scratchMachine>): void {
  spawnSync("herdr", ["probe"], { env: machine.env });
  machine.node("--input-type=module", "-e", "await fetch('http://127.0.0.1:9/').catch(() => {})");
  machine.node("--input-type=module", "-e", "import net from 'node:net'; try { net.connect(9, '127.0.0.1'); } catch {}");
  assert.deepEqual(machine.spyCalls(), ["herdr probe", "fetch http://127.0.0.1:9/", "connect"]);
  writeFileSync(machine.spyLog, "");
}

test("HEY-29 scenario 1: the command, run as the tool runs it, writes the Mac's rows before and after into the named directory and prints their absolute paths, before first", () => {
  const machine = scratchMachine();
  const ran = machine.run(machine.out);
  assert.equal(ran.status, 0, ran.stderr);
  const printed = ran.stdout.trimEnd().split("\n");
  assert.deepEqual(printed, [join(machine.out, BEFORE), join(machine.out, AFTER), join(machine.out, RUN)]);
  assert.ok(printed.every(isAbsolute));
  assert.deepEqual(Object.keys(tree(machine.out)).toSorted(compareCodeUnits), [AFTER, BEFORE, RUN]);
});

test("HEY-29 scenario 2: the row for the Mac's starting state is a warning at @57d1f327 with v0.4.18 the newest release", () => {
  const { before } = writtenByMain();
  assert.equal(before[0], `WARN  ${WEB}: at @57d1f327, the newest release is v0.4.18`);
  assert.equal(before[1], "      fix: run `atomaut update`, which moves it, or `herdr plugin install devswha/herdr-web-ui --ref v0.4.18 -y`");
});

test("HEY-29 scenario 3: after upkeep the row is ok at v0.4.18, the old id was uninstalled after the install, and one entry is listed", () => {
  const { after, run } = writtenByMain();
  assert.deepEqual(after, [`ok    ${WEB}: at v0.4.18, which is the newest release`]);
  const [install, uninstall] = ["plugin install devswha/herdr-web-ui --ref v0.4.18 -y", "plugin uninstall devswha.herdr-web-ui"].map((call) => run.indexOf(call));
  assert.ok(install >= 0 && uninstall > install, run.join("\n"));
  assert.equal(run.at(-1), `plugins.json lists: ${NEW_ID}`);
});

test("HEY-29 scenario 4: the command changes nothing on the host: no program or network spy is called, the host's home is as it was, and nothing is written but the named directory", () => {
  const machine = scratchMachine();
  assertSpiesRecord(machine);
  const homeBefore = tree(machine.home);
  const ran = machine.run(machine.out);
  assert.equal(ran.status, 0, ran.stderr);
  assert.deepEqual(machine.spyCalls(), []);
  assert.deepEqual(tree(machine.home), homeBefore);
  assert.deepEqual(readdirSync(machine.tmp), []);
  assert.deepEqual(readdirSync(machine.root).toSorted(compareCodeUnits), ["home", "network-spy.mjs", "out", "spies", "spy-calls.log", "tmp"]);
});

test("HEY-29 scenario 5: the docs name the installed tool's doctor as the one to read, and say why the `agent-org` on PATH showed no herdr rows and until when", () => {
  const documentation = readFileSync(new URL("../../../docs/installing-and-updating.md", import.meta.url), "utf8");
  const section = documentation.split("\n## ").find((part) => part.startsWith("Reading the herdr plugin row\n")) ?? "";
  assert.ok(section.includes("node ~/.atomaut/tool/current/src/bin.ts doctor"), section);
  assert.match(section, /older checkout[^.]*prints none/);
  assert.match(section, /A11-310[^.]*until a host has had it/);
  assert.ok(section.includes("atomaut herdr-upkeep:rows <dir>"), section);
  assert.match(section, /when `herdr` is on `PATH`/);
  assert.match(section, /reads no Mac[^.]*recorded/);
  assert.match(section, /exits 0 when[^.]*upkeep reports no failure/);
});

/** A recorded failed install of v0.4.19: upkeep does not run it again (HEY-78) and reports nothing, so the row after it still names the failed step. */
const FAILED_EARLIER = {
  repo: REPO, newest: "v0.4.18",
  failed: { command: "herdr plugin install devswha/herdr-web-ui --ref v0.4.19 -y", tag: "v0.4.19", output: "bun install failed", at: "2026-10-24T09:00:00.000Z" },
};

test("HEY-29: a run that does not end as expected exits 1, says why, and still writes the three files", () => {
  const heldAtANewerTag: Start = {
    remote: `${"a".repeat(40)}\trefs/tags/v0.4.19`,
    last: { kind: "status", status: { checkedAt: "2026-10-24T09:50:00.000Z", herdr: { newest: "0.9.5" }, plugins: [FAILED_EARLIER] } },
  };
  const cases: readonly (readonly [Start, string])[] = [
    [{ unchanged: true }, "upkeep reported a failure"],
    [{ plugins: [] }, "the row before upkeep is not a warning"],
    [heldAtANewerTag, "the row after upkeep is not ok"],
  ];
  for (const [start, why] of cases) assertEndsShort(start, why);
});

/** Asserts that a run laid over with `start` exits 1, says `why`, and still writes the three files. */
function assertEndsShort(start: Start, why: string): void {
  const { out } = scratchMachine();
  const { code, said } = mainFor([out], start);
  assert.deepEqual([code, said.at(-1), Object.keys(tree(out)).toSorted(compareCodeUnits)], [1, `herdr-upkeep:rows: ${why}`, [AFTER, BEFORE, RUN]]);
}

test("HEY-29: what upkeep failed at is written in the run file", () => {
  const { out } = scratchMachine();
  mainFor([out], { fail: ["plugin uninstall devswha.herdr-web-ui"] });
  assert.match(readFileSync(join(out, RUN), "utf8"), /^failed: .*plugin uninstall devswha\.herdr-web-ui/m);
});

test("HEY-29: the directory is made when absent, the three files are replaced, and a file beside them is left alone", () => {
  const out = join(scratchMachine().root, "deeper", "out");
  mainFor([out]);
  writeFileSync(join(out, "notes.txt"), "mine");
  writeFileSync(join(out, BEFORE), "stale");
  mainFor([out]);
  assert.equal(readFileSync(join(out, "notes.txt"), "utf8"), "mine");
  assert.match(readFileSync(join(out, BEFORE), "utf8"), /^WARN  herdr plugin/);
});

test("HEY-29: a file to be written that is a symlink is replaced, and what it pointed at is not written", () => {
  const machine = scratchMachine();
  const outside = join(machine.root, "outside.txt");
  writeFileSync(outside, "not mine");
  mkdirSync(machine.out);
  symlinkSync(outside, join(machine.out, BEFORE));
  mainFor([machine.out]);
  assert.equal(readFileSync(outside, "utf8"), "not mine");
  assert.match(readFileSync(join(machine.out, BEFORE), "utf8"), /^WARN  herdr plugin/);
});

test("HEY-29: a file where the directory should be exits 2 and names it, with no stack trace", () => {
  const blocker = join(scratchMachine().root, "a-file");
  writeFileSync(blocker, "x");
  const { code, said } = mainFor([blocker]);
  assert.equal(code, 2);
  assert.equal(said.length, 1);
  assert.ok(said[0].startsWith(`herdr-upkeep:rows: cannot write into ${blocker}: `), said[0]);
});

test("HEY-29: no directory, a second one or an unknown flag exits 2 with the usage line and writes nothing", () => {
  const machine = scratchMachine();
  const before = readdirSync(machine.root).toSorted(compareCodeUnits);
  const refused = [[], [machine.out, join(machine.root, "other")], ["--fast", machine.out]].map((argv) => mainFor(argv));
  assert.deepEqual(refused, Array.from({ length: 3 }, () => ({ code: 2, said: [USAGE] })));
  assert.deepEqual(readdirSync(machine.root).toSorted(compareCodeUnits), before);
});

test("HEY-29: the hook lets `atomaut herdr-upkeep:rows <dir>` through for a worker and for a verifier run, by name and through `current`", () => {
  const commands = ["atomaut herdr-upkeep:rows out", "node ~/.agent-org/tool/current/src/bin.ts herdr-upkeep:rows out"];
  const verdicts = commands.flatMap((command) => [{}, { writer: true }].map((options) => toolVerdict("Bash", { command }, options).code));
  assert.deepEqual(verdicts, [0, 0, 0, 0]);
});
