// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the upkeep runs on a stand-in herdr; the child process has spies for herdr, git, bun, systemctl, launchctl and the network, so nothing real is reached
/** HEY-29: `herdr-upkeep:rows` writes doctor's herdr plugin row for the Mac's recorded state, before and after upkeep, from any host, without changing it (A11-287's After-merge check). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tree } from "../../lib/stand-ins/spy-fixture.ts";
import { toolVerdict } from "../../ticket-mode/hook.ts";
import { NEW_ID, REPO } from "./herdr-upkeep-fixture.ts";
import type { Start } from "./herdr-upkeep-fixture.types.ts";
import type { MainOutcome } from "./herdr-upkeep-rows.types.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { main } from "./herdr-upkeep-rows.ts";
import { BEFORE, AFTER, RUN, scratchMachine } from "./herdr-upkeep-rows.test.support.ts";

const USAGE = "usage: atomaut herdr-upkeep:rows <dir>";

const WEB = "herdr plugin devswha/herdr-web-ui";

/** The lines of each of the three files a run with the Mac's recorded state writes. */
function writtenByMain() {
  const { out } = scratchMachine();
  assert.equal(mainFor([out]).code, 0);
  const linesOf = (file: string) => readFileSync(join(out, file), "utf8").trimEnd().split("\n");
  return { before: linesOf(BEFORE), after: linesOf(AFTER), run: linesOf(RUN) };
}

/** What `main` says and returns for `argv`, with `start` laid over the Mac's recorded state. */
function mainFor(argv: string[], start?: Start): MainOutcome {
  const said: string[] = [];
  const code = main(argv, { out: { log: (line: string) => { said.push(line); }, error: (line: string) => { said.push(line); } }, start });
  return { code, said };
}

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
