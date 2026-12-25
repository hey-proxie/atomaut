/**
 * no-token: none -- starts only `node` and `sh` on directories this file makes; nothing reaches `gh`, `herdr` or the network
 *
 * THE COMMAND LINE OF `suite-slot-hold.ts` AS A PROGRAM: `low` runs a command at the suites' priority in no slot (HEY-55), and the two slot modules run their command line when started through a symlinked
 * folder (HEY-298). A file of its own, because the cases that hold slots in `suite-slot-hold.e2e.test.ts` use most of the 50 programs a file may start.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { runLow } from "../suite-slots/suite-slot-hold.ts";
import { NICE_LEVEL, SLOT_DIR_ENV, SLOT_ENV } from "../suite-slots/suite-slots.ts";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const SELF = join(REPO, "src", "suite-slots/suite-slot-hold.ts");
const MAX_NICE = 19;
const RELEASE_LIMIT_MS = 3000;
const scratch = mkdtempSync(join(tmpdir(), "suite-slot-hold-cli-"));
const started: ChildProcess[] = [];
after(() => {
  for (const child of started) child.kill("SIGKILL");
  rmSync(scratch, { recursive: true, force: true });
});
let counter = 0;
const fresh = (name: string): string => {
  counter += 1;
  const dir = join(scratch, `${name}-${counter}`);
  mkdirSync(dir, { recursive: true });
  return dir;
};

/** The environment of a ticket's run on this host that shares the slot directory `dir`, with `extra` over it. */
const env = (dir: string, extra: Record<string, string | undefined> = {}): NodeJS.ProcessEnv =>
  ({ ...process.env, CI: undefined, [SLOT_ENV]: undefined, ATOMAUT_TICKET: "HEY-TEST", [SLOT_DIR_ENV]: dir, ...extra });

const pause = (ms: number): Promise<unknown> => new Promise((done) => setTimeout(done, ms));
const until = async (what: string, holds: () => boolean | Promise<boolean>, ms = 10_000): Promise<void> => {
  const stop = Date.now() + ms;
  while (!(await holds())) {
    assert.ok(Date.now() < stop, `timed out waiting for ${what}`);
    await pause(10);
  }
};

/** The `nice` field (19th) of a `/proc` `stat` line; the `comm` field may hold spaces, so split after `)`. */
const niceOf = (stat: string): number => Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[16]);
const ownNice = (): number => niceOf(readFileSync("/proc/self/stat", "utf8"));
const lowered = (): number => Math.min(MAX_NICE, ownNice() + NICE_LEVEL);

const gone = (pid: number): boolean => /^$|\) Z /.test(procText(pid, "stat"));

/** The `file` that `/proc` has for `pid`, empty for a process that has ended or is another user's. */
function procText(pid: number, file: string): string {
  try {
    return readFileSync(`/proc/${pid}/${file}`, "utf8");
  } catch {
    return "";
  }
}

describe("the typecheck runs at low priority and takes no slot", () => {
  const low = (command: string, extra: Record<string, string | undefined> = {}) =>
    spawnSync(process.execPath, [SELF, "low", "--", "sh", "-c", command], { env: env(fresh("low"), extra), encoding: "utf8" });

  test("its command runs niced and in the idle I/O class, in no slot, and its status comes back", () => {
    const { stdout, status } = low(`cat /proc/$$/stat; ionice -p $$; echo "slot=\${${SLOT_ENV}-none}"; exit 7`);
    const [stat, io, slot] = stdout.split("\n");
    assert.equal(status, 7);
    assert.equal(niceOf(stat), lowered());
    assert.match(io, /^idle/);
    assert.equal(slot, "slot=none");
  });

  async function niceUnder(extra: Record<string, string | undefined>): Promise<number> {
    const seen = join(fresh("low-as-is"), "stat");
    assert.equal(await runLow({ command: "sh", args: ["-c", 'cat /proc/$$/stat > "$0"', seen], env: env(fresh("low"), extra), platform: "linux" }), 0);
    return niceOf(readFileSync(seen, "utf8"));
  }

  test("on a runner, or inside a slot, which already has the priority, it runs as it is", async () => {
    for (const extra of [{ CI: "true" }, { [SLOT_ENV]: "0" }]) assert.equal(await niceUnder(extra), ownNice(), JSON.stringify(extra));
  });

  test("off Linux it runs as it is", async () => {
    const seen = join(fresh("low-mac"), "stat");
    const args = ["-c", 'cat /proc/$$/stat > "$0"', seen];
    assert.equal(await runLow({ command: "sh", args, env: env(fresh("low")), platform: "darwin" }), 0);
    assert.equal(niceOf(readFileSync(seen, "utf8")), ownNice());
  });

  test("a signal sent to it reaches the command, which does not outlive it", async () => {
    const pidFile = join(fresh("low-signal"), "pid");
    const script = 'echo $$ > "$0.tmp"; mv "$0.tmp" "$0"; exec sleep 30';
    const wrapper = spawn(process.execPath, [SELF, "low", "--", "sh", "-c", script, pidFile], { env: env(fresh("low")), stdio: "ignore" });
    started.push(wrapper);
    await until("the command to start", () => existsSync(pidFile));
    const command = Number(readFileSync(pidFile, "utf8"));
    assert.equal(gone(command), false, "CONTROL: it is running");
    wrapper.kill("SIGTERM");
    await until("the command to end", () => gone(command), RELEASE_LIMIT_MS);
  });
});

describe("every acquire is recorded, and `report` reads it", () => {
  test("HEY-298: started through a symlinked folder, `report` and `suite-slots.ts` run their command line and do not exit 0 having printed nothing", () => {
    const dir = fresh("linked-report");
    const link = join(fresh("linked-tool"), "current");
    symlinkSync(REPO, link);
    const through = (script: string, ...args: string[]) => spawnSync(process.execPath, [join(link, "src", script), ...args], { env: env(dir), encoding: "utf8" });
    assert.match(through("suite-slots/suite-slot-hold.ts", "report", "--hours", "1").stdout, /slotted runs: 0\nmost slots held at one moment: 0\n/);
    assert.match(through("suite-slots/suite-slots.ts").stderr, /usage:/);
    const imported = (script: string): number | null => {
      const code = `await import(${JSON.stringify(pathToFileURL(join(REPO, "src", script)).href)});`;
      return spawnSync(process.execPath, ["--input-type=module", "-e", code, "no-such-file"], { env: env(dir) }).status;
    };
    assert.deepEqual(["suite-slots/suite-slot-hold.ts", "suite-slots/suite-slots.ts"].map(imported), [0, 0], "an argv[1] that is no file starts no command line and throws nothing");
  });
});
