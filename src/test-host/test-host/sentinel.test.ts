import assert from "node:assert/strict";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { PROJECT_TREE_ENV } from "../test-host-project-tree.ts";
import { TEST_HOST_LAID_ENV } from "./run-variables.ts";
import { watchLiveHost, watchNamedTree } from "./sentinel.ts";

const declarationIn = (root: string) => join(root, ".agent-org", "project.json");

/**
 * A host file in `dir` naming `projects`, standing in for a machine's live one.
 * @param directory the directory the host is named in
 */
const hostNaming = (directory: string, projects: unknown) => write(join(directory, "host.json"), JSON.stringify({ projects }));

/** Write `text` at `path`, making its directory, and return the path. */
function write(path: string, text: string): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
}

test("the sentinel watches the settings folder's project.json when a project names one, and the checkout's when it does not", async () => {
  const directory = temporaryDirectory("test-host-watch-");
  const settings = join(directory, "settings");
  const checkout = join(directory, "checkout");
  const inCheckout = join(directory, "only-checkout");
  for (const root of [settings, checkout, inCheckout]) write(declarationIn(root), "{}");
  const host = hostNaming(directory, [{ id: "a", checkout, settings }, { id: "b", checkout: inCheckout }]);
  const changed = await watchLiveHost({ ATOMAUT_HOST: host }, directory);
  assert.deepEqual(changed(), [], "nothing written, nothing named");
  write(declarationIn(checkout), "{\"not\":\"watched\"}");
  assert.deepEqual(changed(), [], "a project with `settings` is not read from its checkout");
  write(declarationIn(settings), "{\"a\":1}");
  write(declarationIn(inCheckout), "{\"b\":1}");
  assert.deepEqual(changed(), [declarationIn(settings), declarationIn(inCheckout)]);
});

test("the sentinel names a changed host file, a declaration that appears, one that goes, and one written through a symlink", async () => {
  const directory = temporaryDirectory("test-host-states-");
  const appears = join(directory, "appears");
  const goes = join(directory, "goes");
  const linked = join(directory, "linked");
  write(declarationIn(goes), "{}");
  const target = write(join(directory, "elsewhere", "project.json"), "{}");
  mkdirSync(dirname(declarationIn(linked)), { recursive: true });
  symlinkSync(target, declarationIn(linked));
  const host = hostNaming(directory, [appears, goes, linked].map((checkout) => ({ checkout })));
  const changed = await watchLiveHost({ ATOMAUT_HOST: host }, directory);
  write(declarationIn(appears), "{}");
  rmSync(declarationIn(goes));
  writeFileSync(target, "{\"rewritten\":true}");
  writeFileSync(host, "{}");
  assert.deepEqual(changed(), [host, declarationIn(appears), declarationIn(goes), declarationIn(linked)]);
});

test("a host file that cannot be read as one names no declaration to watch", async () => {
  const directory = temporaryDirectory("test-host-unreadable-");
  const host = write(join(directory, "host.json"), "not json");
  const changed = await watchLiveHost({ ATOMAUT_HOST: host }, directory);
  write(declarationIn(directory), "{}");
  assert.deepEqual(changed(), []);
});

test("the sentinel follows the ticket run's host, and the tool's fallback when ATOMAUT_HOST is unset, but never the host a run laid", async () => {
  const directory = temporaryDirectory("test-host-sources-");
  const ticket = hostNaming(join(directory, "ticket"), []);
  const fallback = hostNaming(join(directory, "home", ".atomaut"), []);
  const laid = hostNaming(join(directory, "laid"), []);
  const ofTicket = await watchLiveHost({ ATOMAUT_HOST: laid, [TEST_HOST_LAID_ENV]: laid, ATOMAUT_TICKET_HOST: ticket }, directory);
  const ofFallback = await watchLiveHost({}, join(directory, "home"));
  for (const host of [ticket, fallback, laid]) writeFileSync(host, "{}");
  assert.deepEqual(ofTicket(), [ticket]);
  assert.deepEqual(ofFallback(), [fallback]);
});

test("HEY-383: when a host:install unit names the fallback host file, the sentinel still follows <home>/host.json, which the launcher exports", async () => {
  const home = temporaryDirectory("test-host-units-");
  const own = hostNaming(join(home, ".atomaut"), []);
  const project = hostNaming(join(home, "project"), []);
  write(join(home, ".config", "systemd", "user", "acme-worktree-prune.service"), `[Service]\nEnvironment=ATOMAUT_HOST=${project}\n`);
  const changed = await watchLiveHost({}, home);
  for (const host of [own, project]) writeFileSync(host, "{}");
  assert.deepEqual(changed().toSorted(compareCodeUnits), [own, project].toSorted(compareCodeUnits));
});

test("the named checkout's project.json and host.json are watched, and nothing is when none is named", () => {
  const checkout = temporaryDirectory("named-tree-watched-");
  const declarations = [join(checkout, ".agent-org", "project.json"), join(checkout, ".agent-org", "host.json")];
  const changed = watchNamedTree({ [PROJECT_TREE_ENV]: checkout });
  const unnamed = watchNamedTree({});
  assert.deepEqual(changed(), []);
  for (const path of declarations) write(path, "{}");
  assert.deepEqual(changed(), declarations);
  assert.deepEqual(unnamed(), []);
});
