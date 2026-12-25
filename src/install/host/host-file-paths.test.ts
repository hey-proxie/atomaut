// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads the no-token declaration only from a line comment
// no-token: none -- a host file in a temporary directory; no token, key or GitHub call is made
/** HEY-280: every path of the host file that is in a moved folder is rewritten, and nothing that only looks like one. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { rewriteHostFilePaths, withMovedPaths } from "./host-file-paths.ts";

const HOME = "/home/alice";
const FOLDERS = [{ old: `${HOME}/.agent-org`, next: `${HOME}/.atomaut` }, { old: `${HOME}/.local/state/agent-org`, next: `${HOME}/.local/state/atomaut` }];
const moved = (value: unknown) => JSON.parse(withMovedPaths(JSON.stringify(value), FOLDERS, HOME)) as unknown;

test("HEY-280: whole values, paths inside a longer string, keys and the ~/ spelling are rewritten", () => {
  assert.deepEqual(moved({
    whole: `${HOME}/.agent-org`, below: [`${HOME}/.agent-org/a b.md`], home: "~/.agent-org/x", state: `${HOME}/.local/state/agent-org/tickets`,
    list: `/usr/bin:${HOME}/.agent-org/bin:~/.agent-org/bin`, command: `cat "${HOME}/.agent-org/x" && ls\n${HOME}/.agent-org`, [`${HOME}/.agent-org/key`]: 1,
  }), {
    whole: `${HOME}/.atomaut`, below: [`${HOME}/.atomaut/a b.md`], home: "~/.atomaut/x", state: `${HOME}/.local/state/atomaut/tickets`,
    list: `/usr/bin:${HOME}/.atomaut/bin:~/.atomaut/bin`, command: `cat "${HOME}/.atomaut/x" && ls\n${HOME}/.atomaut`, [`${HOME}/.atomaut/key`]: 1,
  });
});

test("HEY-280: a look-alike, a project's own folder, another root and the config folder are left as they are", () => {
  const kept = [`${HOME}/.agent-orgs/x`, `${HOME}/.agent-org-other`, `${HOME}/.agent-org.bak`, "/srv/app/.agent-org/project.json", `/mnt${HOME}/.agent-org/x`, `${HOME}/.config/agent-org/key`, String.raw`\.local/bin/(gh|agent-org)\b`];
  assert.deepEqual(moved(kept), kept);
});

/** A host file with one old path, in a temporary directory, and its rewrite. */
function hostFile() {
  const directory = temporaryDirectory("host-file-paths-");
  const hostPath = join(directory, "host.json");
  const text = `{\n    "tool":   "${HOME}/.agent-org/tool",\n    "port": 1\n}\n`;
  writeFileSync(hostPath, text, { mode: 0o600 });
  const warned: string[] = [];
  const rewrite = (path = hostPath) => rewriteHostFilePaths({ hostPath: path, folders: FOLDERS, home: HOME }, (line) => { warned.push(line); });
  return { dir: directory, hostPath, text, warned, rewrite };
}

test("HEY-280: the file keeps its formatting and mode, its old text is kept beside it, and a second rewrite does nothing", () => {
  const host = hostFile();
  assert.equal(host.rewrite().length, 1);
  assert.equal(readFileSync(host.hostPath, "utf8"), host.text.replace(".agent-org", ".atomaut"));
  assert.equal(statSync(host.hostPath).mode & 0o777, 0o600);
  const copy = readdirSync(host.dir).find((name) => name.startsWith("host.json.bak-")) ?? "";
  assert.equal(readFileSync(join(host.dir, copy), "utf8"), host.text);
  assert.equal(statSync(join(host.dir, copy)).mode & 0o777, 0o600);
  assert.deepEqual([host.rewrite(), host.warned], [[], []]);
});

test("HEY-280: on a host that moved earlier, a linked or read-only file that names an old path is said and not written", () => {
  const host = hostFile();
  const link = join(host.dir, "link.json");
  symlinkSync(host.hostPath, link);
  assert.deepEqual(host.rewrite(link), []);
  chmodSync(host.hostPath, 0o400);
  assert.deepEqual(host.rewrite(), []);
  assert.match(host.warned[0] ?? "", /were not rewritten: .*link\.json is a symbolic link/);
  assert.match(host.warned[1] ?? "", /were not rewritten: .*cannot be written/);
  assert.equal(readFileSync(host.hostPath, "utf8"), host.text);
});
