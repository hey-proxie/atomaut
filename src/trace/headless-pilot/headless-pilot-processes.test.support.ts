/**
 * THE IN-MEMORY PROCESS START THE PILOT IS UNIT-TESTED OVER: it answers `claude --version`, a `claude` run and an Acceptance that is one `test -f <file>`, and refuses every other command by name.
 * `headless-pilot-processes.e2e.test.ts` runs one list of cases against it and against real programs, so it cannot drift.
 */
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Spawn } from "./headless-pilot.types.ts";
import type { ClaudeRunGiven, ProcessesGiven, Started } from "./headless-pilot-processes.types.ts";
import { CLAUDE_VERSION, streamOf, writeTranscript } from "./headless-pilot.test.support.ts";

/**
 * The stand-in, everything it was asked to start, and of those the `claude` runs without the version asks. A `claude` other than `claudeBin` is one that is not there.
 * @param given the one `claude` that exists, where it leaves its transcript and how the next run ends
 * @param given.claudeBin the path of the `claude` that exists
 * @param given.configDir the config directory the run's transcript is left in
 * @param given.play how the next run ends
 */
export function memoryProcesses({ claudeBin, configDir, play }: ProcessesGiven) {
  const started: Started[] = [];
  const spawn: Spawn = (command, arguments_, options) => {
    started.push({ command, args: arguments_, options });
    if (command === "bash") return shell(arguments_, String(options.cwd));
    if (command !== claudeBin) return { status: null, stdout: "", error: new Error(`spawnSync ${command} ENOENT`) };
    if (arguments_[0] === "--version") return { status: 0, stdout: `${CLAUDE_VERSION}\n` };
    return claudeRun({ configDir, cwd: String(options.cwd), play: play() });
  };
  const launches = () => started.filter((one) => one.command === claudeBin && one.args[0] !== "--version");
  return { spawn, started, launches };
}

function claudeRun({ configDir, cwd, play }: ClaudeRunGiven) {
  if (play.accept === "pass") writeFileSync(join(cwd, "accept.ok"), "ok");
  writeTranscript(configDir);
  return { status: play.exit, stdout: streamOf(play.subtype) };
}

function shell(arguments_: string[], cwd: string) {
  const [flag, command = ""] = arguments_;
  const file = /^test -f (\S+)$/.exec(command)?.[1];
  if (flag !== "-c" || file === undefined) throw new Error(`the in-memory shell does not know \`bash ${arguments_.join(" ")}\``);
  return { status: existsSync(join(cwd, file)) ? 0 : 1, stdout: "" };
}
