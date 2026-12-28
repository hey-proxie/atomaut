/**
 * Test support: what `git config --file <path> --get-all <key>` says, read here from the file, for a test whose code only asks a config file for a value. It reads what these tests write:
 * `[section]` and `[section "subsection"]` headers and `name = value` lines, with no quotes, comments or includes. `gh-identity-host-check.e2e.test.ts` compares it with git.
 * And what `identityHost`'s set-up starts: the fake code host's door installer, whose copy is made here. `host:install` runs the real one in the same end-to-end file.
 */
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import type { Asked, Said, StandIn } from "../../lib/stand-ins/stand-in-programs.test.support.types.ts";
import type { ConfigLine } from "./git-config.test.support.types.ts";

/** Answers the call `asked`: `git config --file <path> --get-all <key>`, and nothing else. Exit 1 is git's "no such key", which a missing file is too. */
export const gitConfigStandIn: StandIn = (asked: Asked): Said | undefined => {
  const [command, fileFlag, path, getFlag, key, ...rest] = asked.args;
  const isRead = asked.file === "git" && command === "config" && fileFlag === "--file" && getFlag === "--get-all" && rest.length === 0;
  if (!isRead) return undefined;
  const values = existsSync(path!) ? valuesOf(readFileSync(path!, "utf8"), key!) : [];
  return values.length === 0 ? { status: 1 } : { stdout: values.map((value) => `${value}\n`).join("") };
};

/** Answers `asked` when it is one of the two programs a host with in-sync identity files is set up and read with: `git config` as above, and the door installer. */
export const identityStandIn: StandIn = (asked) => gitConfigStandIn(asked) ?? doorInstalled(asked);

function doorInstalled({ file, args }: Asked): Said | undefined {
  const [installer, target, ...rest] = args;
  const isInstall = file === "bash" && rest.length === 0 && installer?.endsWith("/install-reviewer-bin.sh") === true;
  if (!isInstall || target === undefined) return undefined;
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(join(dirname(installer!), "pr-review-verdict.sh"), target);
  chmodSync(target, 0o755);
  return { stdout: "" };
}

/**
 * The values of `key` in the config `text`, in the order they are written.
 * @param text the config file's text
 * @param key the key as git spells it: section, subsection and name joined by dots
 */
function valuesOf(text: string, key: string): string[] {
  let section = "";
  const values: string[] = [];
  const lines = text.split("\n").map((raw) => raw.trim());
  for (const line of lines) {
    const header = /^\[([A-Za-z0-9.-]+)(?: "(.*)")?\]$/.exec(line);
    if (header) section = header[2] === undefined ? header[1]! : `${header[1]}.${header[2]}`;
    else values.push(...valueOn(line, { section, key }));
  }
  return values;
}

function valueOn(line: string, { section, key }: ConfigLine): string[] {
  const set = /^([A-Za-z][A-Za-z0-9-]*)\s*=(.*)$/.exec(line);
  return set && `${section}.${set[1]}` === key ? [set[2]!.trim()] : [];
}
