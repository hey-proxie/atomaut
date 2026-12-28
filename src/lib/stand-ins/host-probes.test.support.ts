/** Test support: what a host's `git` and `codex` answer the checks of a unit test, so that none is started. `host-probes.e2e.test.ts` puts the git questions to the real git. */
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import type { Asked, Said } from "./stand-in-programs.test.support.types.ts";

/**
 * A host with no `codex`, a tool checkout at no release tag, a units directory that is in no checkout, a reviewer door installed where none was, and git config files read as `git config --file` reads them.
 * @param asked the program the code under test asked for
 * @param asked.file the program's name
 * @param asked.args its arguments
 */
export function hostProbes({ file, args }: Asked): Said | undefined {
  if (file === "codex") return { error: "ENOENT" };
  if (file === "bash" && args[0]?.endsWith("/install-reviewer-bin.sh")) return doorInstalled(args[0], args[1]!);
  if (file !== "git") return undefined;
  if (args[0] === "tag") return { stdout: "" };
  if (args[2] === "rev-parse") return { status: 128, stderr: "fatal: not a git repository\n" };
  return args[0] === "config" && args[1] === "--file" ? configValues(args[2]!, args[4]!) : undefined;
}

/** What the fake code host's `installer` leaves at `destination` when nothing was there: its door, executable. */
function doorInstalled(installer: string, destination: string): Said {
  mkdirSync(dirname(destination), { recursive: true });
  copyFileSync(join(dirname(installer), "pr-review-verdict.sh"), destination);
  chmodSync(destination, 0o755);
  return { stdout: "" };
}

/** Every value of `key` in the config file at `path`, a line each; exit 1 when there is none, which a file that is not there has too. */
function configValues(path: string, key: string): Said {
  const values = existsSync(path) ? valuesOf(readFileSync(path, "utf8"), key) : [];
  return values.length === 0 ? { status: 1 } : { stdout: values.map((value) => `${value}\n`).join("") };
}

/** The values of `key` (`section.name`, or `section.subsection.name`) in `text`, the text of a config file written as the fixtures write one: a header, then `name = value` lines. */
function valuesOf(text: string, key: string): string[] {
  const name = key.slice(key.lastIndexOf(".") + 1);
  const wanted = key.slice(0, key.lastIndexOf("."));
  const blocks = text.split(/^(?=\[)/m).filter((block) => sectionOf(block) === wanted);
  return blocks.flatMap((block) => block.split("\n").slice(1)).flatMap((line) => valueOf(line, name));
}

function sectionOf(block: string): string {
  const header = /^\[([^\s\]"]+)(?: "([^"]*)")?\]/.exec(block);
  return header?.[2] === undefined ? (header?.[1] ?? "") : `${header[1]}.${header[2]}`;
}

function valueOf(line: string, name: string): string[] {
  const setting = /^\s*([\w-]+)\s*=\s*(.*?)\s*$/.exec(line);
  return setting?.[1] === name ? [setting[2]!] : [];
}
