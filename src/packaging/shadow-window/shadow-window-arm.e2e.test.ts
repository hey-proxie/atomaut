// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * The shadow window run as programs: the command line, `--arm` over the real gate's closure, and the real candidate child beside the stand-in the unit tests answer it with. Nothing here reaches the network or a real `gh`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { COPY_MARKER, readRecordRows, readWindowMarker, runCandidate } from "../../shadow-window-program.ts";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { answeringProgramsSync } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import { arm, candidateStandIn, TIMER, withRig, writeTick } from "./shadow-window-arm.test.support.ts";
import type { RecordRow, Rig } from "./shadow-window-arm.types.ts";

const RUNNER = fileURLToPath(new URL("../../shadow-window.ts", import.meta.url));
const REPO_SRC = fileURLToPath(new URL("../..", import.meta.url));

test("the candidate's child answers what the stand-in answers for it", () => {
  withRig((fixture) => {
    mkdirSync(fixture.copy, { recursive: true });
    writeFileSync(join(fixture.copy, COPY_MARKER), "");
    const ask = () => runCandidate({ module: fixture.candidate, args: { rows: ["a", "b"] }, copyDir: fixture.copy });
    const real = ask();
    assert.equal(real.orders?.length, 2, real.error ?? "");
    assert.deepEqual(answeringProgramsSync(candidateStandIn, ask), real);
  });
});

/**
 * The runner inherits `ATOMAUT_HOST` from this process; without it the child counts directories up from `src` to find the project, which standalone is the home directory.
 * @param fixture the rig whose directories the runner is given
 * @param flags the extra command-line flags
 */
function cli(fixture: Rig, ...flags: string[]) {
  return spawnSync(process.execPath, [RUNNER, `--live-dir=${fixture.live}`, `--copy-dir=${fixture.copy}`, `--record=${fixture.record}`, `--candidate=${fixture.candidate}`, ...flags],
    { encoding: "utf8" });
}

test("the command line: a windowed run with no marker says NOT-OPEN and exits 0, and a refused one exits 2 and leaves a refused row", () => {
  withRig((fixture) => {
    const dormant = cli(fixture, `--window-timer=${TIMER}`);
    assert.equal(dormant.status, 0, dormant.stderr);
    assert.match(dormant.stdout, /^NOT-OPEN/);
    arm(fixture, new Date());
    mkdirSync(fixture.copy, { recursive: true });
    writeFileSync(join(fixture.copy, "someone-elses-file"), "x");
    writeTick(fixture.live, Date.now());
    const refused = cli(fixture, `--window-timer=${TIMER}`);
    assert.equal(refused.status, 2, "a refused windowed run fails the SHADOW unit");
    assert.match(refused.stderr, /not empty and was not made by this runner/);
    assert.equal(readRecordRows(fixture.record).filter((row: RecordRow) => row.kind === "refused").length, 1);
  });
});

test("the command line: --arm over the REAL gate's closure prints T0, T-end, the hard stop, the commit pair and the stop command; a changed closure file refuses it", () => {
  withRig((fixture) => {
    const tool = join(fixture.root, "tool");
    mkdirSync(tool);
    cpSync(join(REPO_SRC), join(tool, "src"), { recursive: true });
    const git = (...arguments_: string[]) => execFileSync("git", ["-C", tool, "-c", "user.name=t", "-c", "user.email=t@example.com", ...arguments_], { env: sandboxGitEnvironment(), encoding: "utf8" });
    git("init", "-q");
    git("commit", "-q", "--allow-empty", "-m", "snapshot");
    const gate = join(tool, "src", "work-gate.ts");
    const armCli = () => spawnSync(process.execPath, [RUNNER, "--arm", `--live-dir=${fixture.live}`, `--copy-dir=${fixture.copy}`, `--record=${fixture.record}`, `--candidate=${gate}`, `--window-timer=${TIMER}`],
      { encoding: "utf8" });
    const shared = join(tool, "src", "host/host-config.ts");
    const original = readFileSync(shared, "utf8");
    writeFileSync(shared, `${original}\n// drifted\n`);
    const refused = armCli();
    assert.equal(refused.status, 2);
    assert.match(refused.stderr, /does not correspond[^]*host-config\.ts/, "the file that differs is named");
    assert.equal(readWindowMarker(fixture.live), null);
    writeFileSync(shared, original);
    const armed = armCli();
    assert.equal(armed.status, 0, armed.stderr);
    const marker = readWindowMarker(fixture.live);
    assert.ok(marker, "the marker exists");
    assert.match(armed.stdout, new RegExp(String.raw`T0:\s+${marker.t0}`));
    assert.match(armed.stdout, new RegExp(String.raw`T-end:\s+${marker.tEnd}`));
    assert.match(armed.stdout, /Candidate: [0-9a-f]{40} /);
    assert.match(armed.stdout, /Tool: {6}[0-9a-f]{40} /);
    assert.match(armed.stdout, new RegExp(String.raw`Stop:\s+systemctl --user disable --now ${TIMER}`));
    assert.equal(cli(fixture, "--arm").status, 2, "armed once");
  });
});
