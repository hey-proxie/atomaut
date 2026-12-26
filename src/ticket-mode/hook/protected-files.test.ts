/**
 * The host's programs in the bin directory that a worker may not write, by a file tool or a command, and the pool's protected-paths file that names them.
 */

// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the hook decides on text; nothing here starts a process, so nothing reaches gh, git or the network
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { main, protectedFiles, resolveWritePath, toolVerdict } from "../hook.ts";
import { PROTECTED_FILE } from "../worker-files/worker-files.ts";

const HOME_BIN = join(homedir(), ".local", "bin");
/**
 * A worker may not write the routing `gh` or the launcher `atomaut` in the host's bin directory, by a file tool or a command, and may not run the commands that install them.
 */
const PROTECTED = [`${HOME_BIN}/gh`, `${HOME_BIN}/atomaut`];
const toolWrites = (file_path: string, tool = "Write") => toolVerdict(tool, { file_path }, { hostPrograms: PROTECTED }).code;
const commandWrites = (command: string) => toolVerdict("Bash", { command }, { hostPrograms: PROTECTED }).code;

test("A11-84 POSITIVE: a file tool may not write the host's gh wrapper or launcher, and a command may not write them either", () => {
  assert.equal(toolWrites(`${HOME_BIN}/gh`), 2, "a Write to the wrapper");
  assert.equal(toolWrites(`${HOME_BIN}/gh`, "Edit"), 2, "an Edit to the wrapper");
  assert.equal(toolWrites(`${HOME_BIN}/atomaut`, "MultiEdit"), 2, "a MultiEdit to the launcher");
  for (const written of [
    `cp /tmp/gh ${HOME_BIN}/gh`, `cat x > ${HOME_BIN}/gh`, `echo x >> ~/.local/bin/atomaut`, `mv new $HOME/.local/bin/gh`,
    `sed -i 's/a/b/' ${HOME_BIN}/gh`, "rm -f ~/.local/bin/gh", `chmod 755 ${HOME_BIN}/gh`, `dd if=x of=${HOME_BIN}/gh`,
    "pnpm run host:install", "pnpm run host:check --install", "node src/commands/host-units-cli.ts --install --allow-no-apps", "node src/host-units.ts --install --allow-no-apps",
  ]) {
    assert.equal(commandWrites(written), 2, written);
  }
});

test("A11-84 CONTROL: a read of the wrapper, another program in the bin directory and the host's read-only checks are allowed", () => {
  assert.equal(toolWrites(`${HOME_BIN}/herdr`), 0, "an unrelated program in the bin directory");
  assert.equal(toolWrites(`${HOME_BIN}/gh-real`), 0, "`gh-real` is not `gh`");
  for (const read of [`cat ${HOME_BIN}/gh`, "grep -n APP_ROLES ~/.local/bin/gh", `ls -l ${HOME_BIN}`, `cp ${HOME_BIN}/gh-real /tmp/x`,
    "pnpm run host:check", "pnpm run host:check --json"]) {
    assert.equal(commandWrites(read), 0, read);
  }
});

test("A11-84: a write to the host's program is refused with the file named and whose it is", () => {
  const hit = toolVerdict("Write", { file_path: `${HOME_BIN}/gh` }, { hostPrograms: PROTECTED });
  assert.match(hit.say.join("\n"), /is the host's program, which a worker may not write/);
  assert.ok(hit.say.join("\n").includes(`${HOME_BIN}/gh`), "the refusal names the file");
  const command = toolVerdict("Bash", { command: `cp /tmp/gh ${HOME_BIN}/gh` }, { hostPrograms: PROTECTED });
  assert.ok(command.say.join("\n").includes(`${HOME_BIN}/gh, ${HOME_BIN}/atomaut are the host's programs, which a worker may not write`), command.say.join("\n"));
  assert.equal(toolVerdict("Bash", { command: "npm test" }).code, 0, "with no protected list, nothing is protected");
  assert.equal(toolVerdict("Bash", { command: "pnpm run host:install" }).code, 2, "but the install commands are refused regardless");
});

test("A11-84: a write tool's path is resolved as the disk resolves it, so a link into the bin directory is the same file", () => {
  assert.equal(resolveWritePath("/some/where/link/gh", () => HOME_BIN), `${HOME_BIN}/gh`, "a symbolic link in the directory is followed");
  assert.equal(resolveWritePath("~/x/../gh-real", (directory) => directory), join(homedir(), "gh-real"), "`~` is expanded and `..` is resolved");
});

test("A11-84: the pool's protected-paths file is read beside the outcome file, and one that is missing or unreadable falls back to the default bin directory, out loud", () => {
  const directory = temporaryDirectory("hook-protected-paths-");
  const missing = protectedFiles(directory);
  assert.deepEqual(missing.paths, PROTECTED, "no copy: the default bin directory's programs are protected");
  assert.match(missing.note ?? "", /is missing, so the default bin directory's programs are protected/);
  writeFileSync(join(directory, PROTECTED_FILE), JSON.stringify(PROTECTED));
  assert.deepEqual(protectedFiles(directory), { paths: PROTECTED }, "POSITIVE: the copy names the two programs, with no note");
  writeFileSync(join(directory, PROTECTED_FILE), "{ not json");
  assert.deepEqual(protectedFiles(directory).paths, PROTECTED, "an unreadable copy does not leave the programs open");
  assert.match(protectedFiles(directory).note ?? "", /could not read/);
  writeFileSync(join(directory, PROTECTED_FILE), JSON.stringify([1, 2]));
  assert.match(protectedFiles(directory).note ?? "", /is not a list of paths/, "a copy that is not a list of paths is the same case");
  writeFileSync(join(directory, PROTECTED_FILE), "{ not json");
  const payload = JSON.stringify({ tool_name: "Write", tool_input: { file_path: `${HOME_BIN}/gh` } });
  const verdict = main(payload, ["pre-tool-use", directory]);
  assert.equal(verdict.code, 2, "end to end: an unreadable copy still refuses the write to the wrapper");
  assert.match(verdict.say.join("\n"), /could not read .*so the default bin directory's programs are protected/, "and says why it fell back");
});

test("A11-84 CONTROL: a read that names the wrapper, or a host command as an argument, is allowed: only a command that writes the file is refused", () => {
  for (const read of [`grep -n install ${HOME_BIN}/gh`, `ls -ln ${HOME_BIN}/gh`, `cp ${HOME_BIN}/gh /tmp/x`, "grep -n \"host:install\" AGENTS.md", "grep -rn hostUnitsInstall src/"]) {
    assert.equal(commandWrites(read), 0, read);
  }
});

test("A11-84: the protected list is resolved as a write is, so a write through a symbolic link into the bin directory is refused", () => {
  const directory = temporaryDirectory("hook-symlink-");
  const real = join(directory, "real");
  const link = join(directory, "link");
  mkdirSync(real);
  symlinkSync(real, link);
  writeFileSync(join(directory, PROTECTED_FILE), JSON.stringify([join(link, "gh")]));
  const throughRealDirectory = JSON.stringify({ tool_name: "Write", tool_input: { file_path: join(real, "gh") } });
  assert.equal(main(throughRealDirectory, ["pre-tool-use", directory]).code, 2, "the real directory's file is the protected one");
  const throughLink = JSON.stringify({ tool_name: "Write", tool_input: { file_path: join(link, "gh") } });
  assert.equal(main(throughLink, ["pre-tool-use", directory]).code, 2, "and the same file named through the link is refused too");
});
