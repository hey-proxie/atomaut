// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the install, the version reads, the herdr calls and the clock are injected; nothing reaches the network, `gh`, herdr or the host's real tools.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, lstatSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hostSeams } from "./host-seams.ts";
import { TRUST } from "./trust-fixture.ts";
import type { ScratchHomeBody, SmokeFailures } from "./host-seams.types.ts";

test("hostSeams.pinDaemon writes updater.autoUpdateEnabled=false, keeps every other key, and is idempotent; --check writes nothing", () => {
  withScratchHome((home) => {
    const file = join(home, ".codex", "app-server-daemon", "settings.json");
    const seams = hostSeams({ home });
    assert.match(seams.pinDaemonReading(), /^ON \(.*settings\.json is missing, which is the default\)/);
    assert.equal(existsSync(file), false, "a read does not write");
    mkdirSync(join(home, ".codex", "app-server-daemon"), { recursive: true });
    writeFileSync(file, JSON.stringify({ remoteControlEnabled: true, updater: { updateIntervalMinutes: 60 } }));
    assert.match(seams.pinDaemon(), /^switched off/);
    assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { remoteControlEnabled: true, updater: { updateIntervalMinutes: 60, autoUpdateEnabled: false } });
    assert.match(seams.pinDaemon(), /^already off/);
    writeFileSync(file, "[1]");
    assert.throws(() => seams.pinDaemon(), /is not a JSON object/);
  });
});

test("hostSeams.revert repoints each `current` at the release directory for the version, and refuses a version with none", () => {
  withScratchHome((home) => {
    const standalone = join(home, ".codex", "packages", "standalone");
    mkdirSync(join(standalone, "releases", "0.157.0-x86_64-unknown-linux-musl"), { recursive: true });
    mkdirSync(join(standalone, "releases", "0.162.1-x86_64-unknown-linux-musl"), { recursive: true });
    symlinkSync(join(standalone, "releases", "0.162.1-x86_64-unknown-linux-musl"), join(standalone, "current"));
    const versions = join(home, ".local", "share", "claude", "versions");
    mkdirSync(join(versions, "2.1.295"), { recursive: true });
    mkdirSync(join(home, ".local", "bin"), { recursive: true });
    symlinkSync(join(versions, "2.1.296"), join(home, ".local", "bin", "claude"));
    const seams = hostSeams({ home, runProgram: () => { throw new Error("no program may run for a symlink revert"); } });
    seams.revert("codex-cli", "0.157.0");
    assert.equal(readlinkSync(join(standalone, "current")), join(standalone, "releases", "0.157.0-x86_64-unknown-linux-musl"));
    assert.equal(lstatSync(join(standalone, "current")).isSymbolicLink(), true);
    assert.throws(() => seams.revert("codex-cli", "0.150.0"), /no release directory for 0\.150\.0/);
    seams.revert("claude-code", "2.1.295");
    assert.equal(readlinkSync(join(home, ".local", "bin", "claude")), join(versions, "2.1.295"));
  });
});

test("hostSeams.targets: Codex's is the newer of the two updater files with the platform stripped; Claude's is the flag, else the registry", () => {
  withScratchHome((home) => {
    for (const [directory, text] of [["standalone", "0.157.0-x86_64-unknown-linux-musl"], ["app-server-daemon", "0.162.1-x86_64-unknown-linux-musl\n"]]) {
      mkdirSync(join(home, ".codex", "packages", directory), { recursive: true });
      writeFileSync(join(home, ".codex", "packages", directory, "auto-update-version"), text);
    }
    const asked: string[] = [];
    const seams = hostSeams({ home, runProgram: (program, commandArguments) => { asked.push(`${program} ${commandArguments.join(" ")}`); return JSON.stringify({ name: "@anthropic-ai/claude-code", version: "2.1.297" }); } });
    assert.deepEqual(seams.targets("2.1.300"), { "codex-cli": "0.162.1", "codex-daemon": "0.162.1", "claude-code": "2.1.300" });
    assert.deepEqual(asked, [], "a pinned Claude asks nobody");
    assert.equal(seams.targets()["claude-code"], "2.1.297");
    assert.deepEqual(asked, ["curl -fsS --max-time 20 https://registry.npmjs.org/@anthropic-ai/claude-code/latest"], "asked over curl, never npm");
    const blank = hostSeams({ home, runProgram: () => "{}" });
    assert.equal(blank.targets()["claude-code"], undefined);
    const offline = hostSeams({ home, runProgram: () => { throw new Error("ENOTFOUND"); } });
    assert.equal(offline.targets()["claude-code"], undefined);
  });
});

test("hostSeams.smoke closes the scratch workspace on every road, and reports a start that never became ready with the screen", () => {
  const calls: string[][] = [];
  for (const [startFails, readFails] of [[false, false], [true, false], [false, true]] as const) {
    calls.length = 0;
    assertSmokeRoad(calls, { startFails, readFails });
  }
  const none = hostSeams({ home: "/nonexistent", herdr: () => { throw new Error("herdr: no server"); } }).smoke("reviewer", []);
  assert.equal(none.opened, false);
});

function assertSmokeRoad(calls: string[][], { startFails, readFails }: SmokeFailures) {
  const raw = hostSeams({ home: "/nonexistent", herdr: smokeAnswers(calls, { startFails, readFails }) }).smoke("worker", ["--model", "x"]);
  assert.ok(raw.opened);
  assert.equal(raw.opened && raw.started, !startFails);
  assert.equal(raw.opened && raw.pane, readFails ? null : TRUST);
  assert.deepEqual(calls.at(-1)!.slice(0, 5), ["--session", "org", "workspace", "close", "w9"], "the scratch workspace is closed");
  const start = calls.find((c) => c[2] === "agent" && c[3] === "start")!;
  assert.equal(start[start.indexOf("--kind") + 1], "claude");
  assert.deepEqual(start.slice(start.indexOf("--") + 1), ["--model", "x"], "the seat's own launch arguments follow herdr's `--`");
}

function smokeAnswers(calls: string[][], { startFails, readFails }: SmokeFailures) {
  return (commandArguments: string[]): string => {
    calls.push(commandArguments);
    const verb = commandArguments.slice(2, 4).join(" ");
    if (verb === "workspace create") return JSON.stringify({ result: { workspace: { workspace_id: "w9" }, root_pane: { pane_id: "p9" } } });
    if (verb.startsWith("agent start")) { if (startFails) throw Object.assign(new Error("timed out"), { stderr: "agent not ready after 90000 ms" }); return "{}"; }
    if (verb.startsWith("agent read")) { if (readFails) throw new Error("gone"); return TRUST; }
    return "{}";
  };
}

function withScratchHome(body: ScratchHomeBody): void {
  const { home, done } = scratchHome();
  try {
    body(home);
  } finally {
    done();
  }
}

function scratchHome() {
  const home = mkdtempSync(join(tmpdir(), "agent-tool-update-home-"));
  return { home, done: () => rmSync(home, { recursive: true, force: true }) };
}
