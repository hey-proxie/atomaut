// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- reads and writes temporary directories, and serves the board's page on 127.0.0.1; nothing here reaches `gh`, `herdr` or `git`
/** HEY-17: a run without the board key says which UI the board serves at `/`, `atomaut ticket:ui-served`, so an After-merge check about the build can be verified. */
import { test } from "node:test";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { boardKey, boardKeyPath } from "./remote-access/board-key.ts";
import { browserSessions, browserSessionsPath } from "./remote-access/browser-sessions.ts";
import { createConnections } from "./remote-access/connections.ts";
import { main } from "./ui-served-command.ts";
import type { ReleaseOptions, ServedCheck, UiServed } from "./ui-served-command.types.ts";
import type { ListeningPort } from "./ui-server.types.ts";
import { compareCodeUnits } from "../lib/code-unit-order.ts";
import { createUi } from "./ui-server.ts";
import type { ConnectionsRead } from "./remote-access/connections.types.ts";
import assert from "node:assert/strict";

const ATOMAUT = "<!doctype html><html><head><title>Atomaut: Tickets</title></head><body></body></html>";

const jsonOf = (argv: readonly string[], root: string): UiServed => JSON.parse(main(argv, root).out) as UiServed;

test("HEY-17: names the build folder, its version and title, and that /next leads to /", () => {
  const folder = release(temporaryDirectory("ui-served-"), "v0.323.0", { files: { "ui-build/index.html": ATOMAUT } });
  const text = main([], folder);
  assert.equal(text.code, 0);
  assert.equal(text.refused, undefined);
  assert.equal(text.out, [
    `atomaut v0.323.0 at ${folder}`,
    `/ serves the build in ${join(folder, "ui-build")} (v0.323.0, this version's own)`,
    'its root page is titled "Atomaut: Tickets"',
    "/next leads to /",
  ].join("\n"));
  assert.deepEqual(jsonOf(["--json"], folder), {
    version: "v0.323.0", root: folder, build: { dir: join(folder, "ui-build"), version: "v0.323.0", own: true, title: "Atomaut: Tickets", landing: null },
    noBuild: null, looked: [join(folder, "ui-build")], next: "/",
  });
});

/** The root page the board's build has: a redirect to `/tickets`, whose own page is the one titled Atomaut. */
const REDIRECT = '<!DOCTYPE html><html><head><title>Redirecting to /tickets</title><noscript><meta http-equiv="refresh" content="0;url=/tickets"></noscript></head><body><a href="/tickets">Continue</a></body></html>';

test("HEY-17: a root page that redirects is named with the page it sends the browser to, whose title says Atomaut", () => {
  const folder = release(temporaryDirectory("ui-served-"), "v0.323.0", { files: { "ui-build/index.html": REDIRECT, "ui-build/tickets/index.html": ATOMAUT } });
  assert.deepEqual(jsonOf(["--json"], folder).build, { dir: join(folder, "ui-build"), version: "v0.323.0", own: true, title: "Redirecting to /tickets", landing: { path: "/tickets", title: "Atomaut: Tickets" } });
  assert.match(main([], folder).out, /\nits root page is titled "Redirecting to \/tickets" and sends the browser to \/tickets\n\/tickets is titled "Atomaut: Tickets"\n\/next leads to \/$/);
});

test("HEY-17: a redirect off this board names no landing page, and one to a page the build lacks is read as the board answers it, with the nearest page above", () => {
  const off = release(temporaryDirectory("ui-served-"), "v0.323.0", { files: { "ui-build/index.html": REDIRECT.replaceAll('"/tickets"', '"//evil.example/x"').replace("url=/tickets", "url=//evil.example/x") } });
  assert.equal(jsonOf(["--json"], off).build?.landing, null, "a protocol-relative address is not a page of this board");
  const queried = release(temporaryDirectory("ui-served-"), "v0.323.0", { files: { "ui-build/index.html": REDIRECT.replace("url=/tickets", "url=/tickets?from=root#top"), "ui-build/tickets/index.html": ATOMAUT } });
  assert.deepEqual(jsonOf(["--json"], queried).build?.landing, { path: "/tickets", title: "Atomaut: Tickets" }, "a query and a fragment are not part of the page's path");
  const plain = release(temporaryDirectory("ui-served-"), "v0.323.0", { files: { "ui-build/index.html": "<!doctype html><title>Old</title><a href=\"/runs\">runs</a>" } });
  assert.equal(jsonOf(["--json"], plain).build?.landing, null, "a link is not a redirect");
  const missing = release(temporaryDirectory("ui-served-"), "v0.323.0", { files: { "ui-build/index.html": REDIRECT } });
  assert.deepEqual(jsonOf(["--json"], missing).build?.landing, { path: "/tickets", title: "Redirecting to /tickets" });
});

/** Whether this process is stopped from reading a file whose mode is 0: a superuser is not, so a test of an unreadable file cannot run as one. */
const IS_NOT_ROOT = process.getuid?.() !== 0;

test("HEY-17: a page of the build that cannot be read is said to be unreadable and exits 1, and is never reported as a page with no title", { skip: !IS_NOT_ROOT && "a superuser can read a file of mode 0" }, () => {
  assertUnreadable("ui-build/index.html");
  assertUnreadable("ui-build/tickets/index.html");
});

/** Assert that, with the file `unreadable` of a build whose root redirects to `/tickets` made unreadable, both forms of the answer are a failure that names the file. */
function assertUnreadable(unreadable: string): void {
  const folder = release(temporaryDirectory("ui-served-"), "v0.323.0", { files: { "ui-build/index.html": REDIRECT, "ui-build/tickets/index.html": ATOMAUT } });
  chmodSync(join(folder, unreadable), 0);
  const named = new RegExp(`^ticket:ui-served: .*EACCES.*${unreadable.replaceAll(/[./]/g, String.raw`\$&`)}`);
  for (const answer of [main([], folder), main(["--json"], folder)]) assert.deepEqual({ code: answer.code, refused: answer.refused, named: named.test(answer.out) }, { code: 1, refused: true, named: true }, unreadable);
}

/** The release folder `versions/<tag>` of the tool folder `tool`, named by the release tag `tag`, made with `files` (path to text), and with the `package.json` of a release that ships a UI build when `ships` is true. */
function release(tool: string, tag: string, { files = {}, ships = false }: ReleaseOptions = {}): string {
  const folder = join(tool, "versions", tag);
  mkdirSync(folder, { recursive: true });
  if (ships) writeFileSync(join(folder, "package.json"), JSON.stringify({ name: "atomaut", atomaut: { shipsUiBuild: true } }));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(folder, name, ".."), { recursive: true });
    writeFileSync(join(folder, name), text);
  }
  return folder;
}

test("HEY-17: a release with no build of its own is told the older release's build is served, as a fallback", () => {
  const tool = temporaryDirectory("ui-served-");
  release(tool, "v0.322.0", { files: { "ui-build/index.html": ATOMAUT } });
  const newest = release(tool, "v0.323.0", { ships: true });
  const served = jsonOf(["--json"], newest);
  assert.deepEqual(served.build, { dir: join(tool, "versions", "v0.322.0", "ui-build"), version: "v0.322.0", own: false, title: "Atomaut: Tickets", landing: null });
  assert.deepEqual(served.looked, [join(newest, "ui-build"), join(tool, "versions", "v0.322.0", "ui-build")]);
  assert.match(main([], newest).out, /\(v0\.322\.0, an older release's: this version has none\)/);
});

test("HEY-17: a checkout's own ui/dist build is named with no release, and a root page with no title says so", () => {
  const checkout = temporaryDirectory("ui-served-checkout-");
  mkdirSync(join(checkout, "ui", "dist"), { recursive: true });
  writeFileSync(join(checkout, "ui", "dist", "index.html"), "<!doctype html><body>no title</body>");
  const served = jsonOf(["--json"], checkout);
  assert.deepEqual(served.build, { dir: join(checkout, "ui", "dist"), version: null, own: true, title: null, landing: null });
  assert.match(main([], checkout).out, /a checkout's own build\)\nits root page has no title\n/);
});

test("HEY-17: a release whose build is not unpacked yet is told no build was found, that the board shows its Updating page, and exits 1", () => {
  const tool = temporaryDirectory("ui-served-");
  const folder = release(tool, "v0.323.0", { ships: true });
  const text = main([], folder);
  assert.equal(text.code, 1);
  assert.equal(text.refused, undefined, "the answer is on stdout, whatever the code");
  assert.equal(text.out, [
    `atomaut v0.323.0 at ${folder}`,
    `no build was found in: ${join(folder, "ui-build")}`,
    "/ shows the board's Updating page (503) until the build arrives",
    "/next leads to /",
  ].join("\n"));
  assert.deepEqual(jsonOf(["--json"], folder), { version: "v0.323.0", root: folder, build: null, noBuild: "updating", looked: [join(folder, "ui-build")], next: "/" });
});

test("HEY-17: a release that ships no build, with none found, is told the board shows its missing-build page", () => {
  const folder = release(temporaryDirectory("ui-served-"), "v0.1.0");
  assert.match(main([], folder).out, /\/ shows the board's missing-build page \(503\)\n/);
  assert.equal(jsonOf(["--json"], folder).noBuild, "missing");
});

test("HEY-17: a flag it does not read, or an argument, is refused with the usage and exit 2", () => {
  const folder = release(temporaryDirectory("ui-served-"), "v0.323.0", { files: { "ui-build/index.html": ATOMAUT } });
  for (const argv of [["--bogus"], ["extra"], ["--json", "HEY-1"]]) {
    assert.deepEqual(main(argv, folder), { code: 2, out: "usage: atomaut ticket:ui-served [--json]", refused: true }, argv.join(" "));
  }
});

/** Every file under `directory`, with its content and modification time, in order. */
function snapshot(directory: string): readonly string[] {
  return readdirSync(directory, { withFileTypes: true, recursive: true }).filter((each) => each.isFile()).map((each) => join(each.parentPath, each.name)).toSorted(compareCodeUnits)
    .map((file) => `${file} ${statSync(file).mtimeMs} ${readFileSync(file, "utf8")}`);
}

test("HEY-17: asking changes nothing: the build folders, the queue, the answers and the publish files read back as they were, and a missing build is not fetched", () => {
  const tool = temporaryDirectory("ui-served-");
  release(tool, "v0.322.0", { files: { "ui-build/index.html": ATOMAUT } });
  const state = temporaryDirectory("ui-served-state-");
  for (const file of ["queue.json", "answers.json", "publish.json"]) writeFileSync(join(state, file), "{}");
  const bare = release(tool, "v0.323.0", { ships: true });
  const before = [...snapshot(tool), ...snapshot(state)];
  for (const argv of [[], ["--json"]]) {
    assert.equal(main(argv, bare).code, 0, "the fallback build is found");
    assert.equal(main(argv, join(tool, "versions", "v0.324.0-missing")).code, 1);
  }
  assert.deepEqual([...snapshot(tool), ...snapshot(state)], before);
  assert.equal(readdirSync(bare).includes("ui-build"), false, "the build the release ships is not fetched into place by asking");
});

test("HEY-17: it is answered with no board key and no browser sessions file, and the running board still gives an unpaired request only the pairing page", async () => {
  const folder = release(temporaryDirectory("ui-served-"), "v0.323.0", { files: { "ui-build/index.html": ATOMAUT } });
  const stateDirectory = temporaryDirectory("ui-served-state-");
  assert.equal(main(["--json"], folder).code, 0);
  assert.equal(existsSync(boardKeyPath(stateDirectory)), false, "asking made no key");
  await whileServed(stateDirectory, [join(folder, "ui-build")], (base) => Promise.all(["/", "/next"].map((path) => assertPairingPage(base, path))));
});

/** Run `check` against the page of the board over `uiBuilds`, with the key at `stateDirectory`, and stop the board when it ends, however it ends. */
async function whileServed(stateDirectory: string, uiBuilds: readonly string[], check: ServedCheck): Promise<void> {
  await using served = await board(stateDirectory, uiBuilds);
  await check(served.base);
}

/** Assert that an unpaired request for `path` of the page at `base` is answered with the pairing page, which does not say which build is served. */
async function assertPairingPage(base: string, path: string): Promise<void> {
  const unpaired = await fetch(`${base}${path}`, { redirect: "manual" });
  assert.equal(unpaired.status, 200, path);
  const page = await unpaired.text();
  assert.match(page, /<title>Pair this browser<\/title>/, path);
  assert.doesNotMatch(page, /Atomaut/, `${path}: the pairing page does not say which build is served`);
}

/** The board's page over `uiBuilds`, with the key at `stateDirectory`, on a free port of 127.0.0.1 (the page answers only a `Host` that is its own). */
async function board(stateDirectory: string, uiBuilds: readonly string[]) {
  const probe = createServer();
  await new Promise<void>((done) => probe.listen(0, "127.0.0.1", done));
  const { port } = probe.address() as ListeningPort;
  await new Promise<void>((done) => probe.close(() => done()));
  const key = boardKey(boardKeyPath(stateDirectory));
  const sessions = browserSessions(browserSessionsPath(stateDirectory), () => 7);
  const read: ConnectionsRead = { connections: [], refusal: null, migrated: null };
  const connections = createConnections([], { local: { port: 4747, keyPath: boardKeyPath(stateDirectory) } });
  const handler = createUi({ port, key, sessions, read, connections, uiBuilds, noBuild: "missing", healBuild: () => {} }).handle;
  const server = createServer((request: IncomingMessage, response: ServerResponse) => { void handler(request, response); });
  await new Promise<void>((done) => server.listen(port, "127.0.0.1", done));
  return { base: `http://127.0.0.1:${port}`, [Symbol.asyncDispose]: () => new Promise<void>((done) => server.close(() => done())) };
}
