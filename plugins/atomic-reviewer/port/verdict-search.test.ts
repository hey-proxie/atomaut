/** HEY-535: the search for a verdict file opens only what can be one, and remembers what it read. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { basename, join } from "node:path";
import { temporaryDirectory } from "../../../src/lib/temporary-fixture.ts";
import { loadReviewerGate } from "../../../src/ticket-mode/reviewer-port/reviewer-port.ts";
import { PR_URL, H1, H2, verdictLine, atomicReviewerPort, claiming, ghFor, herdr, startingPort } from "./port-fixture.ts";
import type { SearchingGiven } from "./verdict-search.types.ts";

/** When the checkout was made ready, in seconds: tracked files are older than it and a reviewer's are newer. */
const READY = 1_000_000;
const BEFORE = READY - 10;
const AFTER = READY + 10;

const dated = (path: string, seconds: number): void => utimesSync(path, seconds, seconds);

/**
 * A port over the checkout `tree`, which counts the files it opens and collects what it logs, keeping its records in `stateDirectory`. Its checkout seam runs `makeTree`, and its retire reads `uncommitted`. `heads` are the heads reviewers were started for, `refusal` what the checkout answers instead, and `unreadable` the files that do not open.
 * Its `start` dates the record it wrote, when that start wrote one, at `seconds`.
 */
function searching({ tree, stateDirectory = temporaryDirectory("verdict-state-"), makeTree, uncommitted = [], heads, refusal, unreadable = new Set<string>() }: SearchingGiven) {
  const opened: string[] = [];
  const logged: string[] = [];
  const pull = { head: H1 };
  const fake = ghFor(pull);
  let head = H1;
  const port = atomicReviewerPort({ session: "tickets", instance: "work", run: herdr(new Map()).run, ...claiming(fake), checkoutOf: () => tree, ...(heads === undefined ? {} : { heads }),
    spawn: async (order) => ({ label: order.session, workspace: "w7", profile: { kind: "codex", model: "m", effort: "e" } }),
    checkout: async () => { makeTree?.(); return refusal === undefined ? { path: tree, head } : { refusal }; },
    ready: { stateDir: stateDirectory, log: (line) => { logged.push(line); } },
    openFile: (path) => { opened.push(path); return open(unreadable.has(path) ? `${path}.absent` : path, "r"); },
    exists: () => true, uncommittedPaths: async () => uncommitted, removeCheckout: async () => null });
  const record = join(stateDirectory, "review-checkouts", "reviewer-7.json");
  const start = async (at = H1, seconds = READY): Promise<void> => {
    head = at;
    pull.head = at;
    const isKept = existsSync(record) && at === recorded;
    const answer = await port.start({ pr: PR_URL, head: at });
    assert.ok("label" in answer, JSON.stringify(answer));
    if (!isKept && existsSync(record)) dated(record, seconds);
    recorded = at;
  };
  let recorded = "";
  const find = (at = H1) => port.verdictFileOf({ pr: PR_URL, head: at });
  return { port, opened, logged, record, start, find };
}

const VERDICT = `${verdictLine(H1, "convinced")}\n\nbody\n`;
const AS_JSON = JSON.stringify({ head: H1, verdict: "convinced", body: VERDICT });

/** In `tree`, 2,000 files over the top and twenty folders, a good share of them with a verdict's extension, all older than the checkout's record. */
function trackedFiles(tree: string): void {
  const folders = [tree, ...Array.from({ length: 20 }, (_, index) => join(tree, `dir-${index}`))];
  for (const folder of folders.slice(1)) mkdirSync(folder);
  for (let index = 0; index < 2_000; index += 1) {
    const extension = ["md", "json", "ts", "yml"][index % 4];
    write(join(folders[index % folders.length], `tracked-${index}.${extension}`), VERDICT, BEFORE);
  }
}

function write(path: string, content: string, seconds: number): void {
  writeFileSync(path, content);
  dated(path, seconds);
}

for (const [name, content, found] of [["verdict.md", VERDICT, "verdict.md"], ["review-verdict.json", AS_JSON, "review-verdict.json.md"]]) {
  test(`with 2,000 tracked files, the verdict in ${name} is found by opening at most 5 files, and a second look opens none`, async () => {
    await loadReviewerGate();
    const tree = temporaryDirectory("verdict-search-");
    const port = searching({ tree, makeTree: () => trackedFiles(tree) });
    await port.start();
    write(join(tree, name), content, AFTER);
    assert.equal(await port.find(), join(tree, found));
    assert.ok(port.opened.length > 0 && port.opened.length <= 5, `${port.opened.length} opens`);
    port.opened.length = 0;
    assert.equal(await port.find(), join(tree, found));
    assert.deepEqual(port.opened, []);
  });
}

test("only a file with a verdict's extension, in any case, and newer than the checkout is opened", async () => {
  await loadReviewerGate();
  const tree = temporaryDirectory("verdict-candidates-");
  const port = searching({ tree });
  await port.start();
  write(join(tree, "verdict.log"), VERDICT, AFTER);
  write(join(tree, "as-old.md"), VERDICT, READY);
  assert.equal(await port.find(), null);
  assert.deepEqual(port.opened, []);
  for (const [seconds, name] of ["verdict.MD", "verdict.txt", "verdict.markdown"].entries()) {
    write(join(tree, name), VERDICT, AFTER + seconds);
    assert.equal(await port.find(), join(tree, name));
  }
});

test("a file changed in size alone, or in modified time alone, is read again", async () => {
  await loadReviewerGate();
  const tree = temporaryDirectory("verdict-changed-");
  const port = searching({ tree });
  await port.start();
  const file = join(tree, "verdict.md");
  write(file, "draft\n", AFTER);
  assert.equal(await port.find(), null);
  write(file, VERDICT, AFTER);
  assert.equal(await port.find(), file, "the size changed");
  write(file, VERDICT.replace("convinced", "uncertain"), AFTER + 1);
  assert.equal(VERDICT.replace("convinced", "uncertain").length, VERDICT.length);
  assert.equal(await port.find(), null, "the time changed");
});

test("a second start at the same head keeps the record, so an earlier reviewer's refused verdict is still found", async () => {
  await loadReviewerGate();
  const tree = temporaryDirectory("verdict-same-head-");
  const port = searching({ tree });
  await port.start();
  write(join(tree, "refused-verdict.md"), VERDICT, AFTER);
  await port.start(H1, AFTER + 100);
  assert.equal(await port.find(), join(tree, "refused-verdict.md"));
});

test("a start at another head ignores a file older than it", async () => {
  await loadReviewerGate();
  const tree = temporaryDirectory("verdict-other-head-");
  const port = searching({ tree });
  await port.start();
  write(join(tree, "verdict.md"), `${verdictLine(H2, "convinced")}\n`, AFTER);
  await port.start(H2, AFTER + 100);
  assert.equal(await port.find(H2), null);
  assert.deepEqual(port.logged, [], "the record is replaced in its existing folder");
});

test("a checkout with no record is searched whatever its files' age", async () => {
  await loadReviewerGate();
  const tree = temporaryDirectory("verdict-no-record-");
  write(join(tree, "verdict.md"), VERDICT, BEFORE);
  assert.equal(await searching({ tree }).find(), join(tree, "verdict.md"));
});

test("a start at a head reviewed before there were records writes none, so the earlier reviewer's refused verdict is still found", async () => {
  await loadReviewerGate();
  const tree = temporaryDirectory("verdict-before-records-");
  write(join(tree, "refused-verdict.md"), VERDICT, BEFORE);
  const port = searching({ tree, heads: new Map([["reviewer-7", H1]]) });
  await port.start();
  assert.equal(existsSync(port.record), false);
  assert.equal(await port.find(), join(tree, "refused-verdict.md"));
});

test("a record that cannot be written is logged, and the reviewer starts", async () => {
  await loadReviewerGate();
  const stateDirectory = temporaryDirectory("verdict-state-blocked-");
  writeFileSync(join(stateDirectory, "review-checkouts"), "a file where the folder goes");
  const port = searching({ tree: temporaryDirectory("verdict-unrecorded-"), stateDirectory });
  await port.start();
  assert.match(port.logged.join("\n"), /could not be written, so the verdict search of reviewer-7 has no time bound: (EEXIST|ENOTDIR)/);
});

test("a retire with no record to remove logs nothing, and one that cannot remove it says why", async () => {
  await loadReviewerGate();
  const port = searching({ tree: temporaryDirectory("verdict-unremovable-") });
  await port.port.retire(PR_URL);
  assert.deepEqual(port.logged, []);
  mkdirSync(join(port.record, "a-folder-where-the-record-goes"), { recursive: true });
  await port.port.retire(PR_URL);
  assert.match(port.logged.join("\n"), /reviewer-7\.json could not be removed: /);
});

test("a checkout that is refused writes no record, and a port that keeps no records starts its reviewer", async () => {
  await loadReviewerGate();
  const port = searching({ tree: temporaryDirectory("verdict-refused-checkout-"), refusal: "no clone", heads: new Map([["reviewer-7", H1]]) });
  assert.deepEqual(await port.port.start({ pr: PR_URL, head: H1 }), { refusal: "no clone" });
  assert.equal(existsSync(port.record), false);
  assert.ok("label" in await startingPort().port.start({ pr: PR_URL, head: "h1" }));
});

test("a file that cannot be read is no verdict, and is read again on the next look", async () => {
  await loadReviewerGate();
  const tree = temporaryDirectory("verdict-unreadable-");
  write(join(tree, "verdict.md"), VERDICT, AFTER);
  const unreadable = new Set([join(tree, "verdict.md")]);
  const port = searching({ tree, unreadable });
  assert.equal(await port.find(), null);
  unreadable.clear();
  assert.equal(await port.find(), join(tree, "verdict.md"));
});

test("a JSON verdict is written again as Markdown once it is newer, and one whose Markdown cannot be written is not found", async () => {
  await loadReviewerGate();
  const tree = temporaryDirectory("verdict-markdown-");
  const port = searching({ tree });
  const json = join(tree, "verdict.json");
  write(json, AS_JSON, AFTER);
  assert.equal(await port.find(), `${json}.md`);
  write(json, AS_JSON.replace("nbody", "nmore"), AFTER + 1);
  assert.equal(await port.find(), `${json}.md`);
  assert.match(readFileSync(`${json}.md`, "utf8"), /more/);
  const blocked = temporaryDirectory("verdict-markdown-blocked-");
  write(join(blocked, "verdict.json"), AS_JSON, AFTER);
  chmodSync(blocked, 0o555);
  assert.equal(await searching({ tree: blocked }).find(), null);
  chmodSync(blocked, 0o755);
});

test("a repost of a JSON file, or of a file that is gone, posts nothing", async () => {
  await loadReviewerGate();
  const tree = temporaryDirectory("verdict-unpostable-");
  write(join(tree, "verdict.json"), AS_JSON, AFTER);
  const port = searching({ tree, heads: new Map([["reviewer-7", H1]]) });
  for (const name of ["verdict.json", "gone.md"]) {
    const answer = await port.port.repostVerdict({ pr: PR_URL, head: H1 }, join(tree, name));
    assert.ok("refusal" in answer && answer.refusal.includes("does not open with a verdict"), name);
  }
});

test("a retire removes the record, and does not report an earlier head's verdict as discarded work", async () => {
  await loadReviewerGate();
  const tree = temporaryDirectory("verdict-retired-");
  write(join(tree, "old-verdict.md"), VERDICT, BEFORE);
  write(join(tree, "work.ts"), VERDICT, AFTER);
  const port = searching({ tree, uncommitted: ["old-verdict.md", "work.ts", "gone.md"] });
  await port.start();
  const answer = await port.port.retire(PR_URL);
  assert.ok("report" in answer);
  assert.match(answer.report ?? "", /had 2 uncommitted change\(s\).*: work\.ts, gone\.md$/);
  assert.equal(existsSync(port.record), false, basename(port.record));
  port.opened.length = 0;
  assert.equal(await port.find(), join(tree, "old-verdict.md"));
  assert.deepEqual(port.opened.map((path) => basename(path)), ["old-verdict.md"], "the retire forgot what the checkout's files said, and the time bound went with the record");
});

test("the record names the checkout's head, so a board started again keeps it for a start at that head", async () => {
  await loadReviewerGate();
  const port = searching({ tree: temporaryDirectory("verdict-record-") });
  await port.start(H1, AFTER);
  assert.deepEqual(JSON.parse(readFileSync(port.record, "utf8")), { head: H1 });
  writeFileSync(port.record, JSON.stringify({ head: H2 }));
  utimesSync(port.record, AFTER, AFTER);
  await port.port.start({ pr: PR_URL, head: H2 });
  assert.equal(statSync(port.record).mtimeMs, AFTER * 1000);
});

test("a folder with a verdict's name is passed over, and the newer of a Markdown and a JSON verdict is found", async () => {
  await loadReviewerGate();
  const tree = temporaryDirectory("verdict-newest-");
  const port = searching({ tree });
  mkdirSync(join(tree, "folder.md"));
  assert.equal(await port.find(), null);
  write(join(tree, "older.md"), VERDICT, AFTER);
  write(join(tree, "newer.json"), AS_JSON, AFTER + 5);
  assert.equal(await port.find(), join(tree, "newer.json.md"));
});
