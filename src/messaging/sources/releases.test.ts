// @ts-check
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, describe, test } from "node:test";

import { forgetActivation } from "../../plugins/active.ts";
import { githubOverWorld } from "../github-over-world.test.support.ts";
import { createLedger } from "../ledger/ledger.ts";
import { createFakeProvider } from "../providers/fake-provider.ts";
import { runWatch } from "../watch/pass.ts";
import { RELEASES } from "../watch/sources.ts";
import { assertReadOnlyGh, declaredCodeRepos } from "../watch/watch-program.ts";
import { baselineKey, firstSentence, observeReleases, releaseKey, seenKeys } from "./releases.ts";
import type { NextNumber, ReadOf } from "./releases.types.ts";
import { unreadGithub } from "./requests-fixture.ts";

const REPO = "a11ign/agent-org";
const OTHER = "a11ign/screenreader-worker";
const NOW = Date.parse("2026-10-04T12:00:00Z");
const MINUTE = 60_000;

const scratch = mkdtempSync(join(tmpdir(), "messaging-releases-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
afterEach(() => forgetActivation());
/** Counts up from one, for the name of each fresh folder. */
function countingFromOne(): NextNumber {
  let count = 0;
  return () => { count += 1; return count; };
}
const nextDirectoryNumber = countingFromOne();
const freshDirectory = () => mkdtempSync(join(scratch, `d${nextDirectoryNumber()}-`));

/**
 * A release as `gh api repos/<r>/releases` returns it, with only the fields the source reads.
 * @param tag the release's tag, whose last dotted number sets its publish minute
 * @param fields the fields that replace or extend the defaults
 */
function release(tag: string, fields: Record<string, unknown> = {}) {
  const minutes = Number(tag.split(".").pop());
  return {
    tag_name: tag, draft: false, prerelease: false, html_url: `https://github.com/${REPO}/releases/tag/${tag}`,
    published_at: new Date(NOW - 600 * MINUTE + minutes * MINUTE).toISOString(), body: `### Patch Changes\n\n- abc1234: Change in ${tag}. And more.`, ...fields,
  };
}

/** The body the real v0.7.8 release carries: a heading, then a changeset bullet that opens with the commit's hash and wraps. */
const REAL_BODY = "\n### Patch Changes\n\n- 7105923: The isolation gate's copy skips an `@a11ign/*` dependency that has no sibling directory when it is spelled as a caret or tilde range (`^0.1.0`, `~0.1.0`), because that is how a package consumes one published from another repository and npm fetches it from the registry;\n  the copy no longer fails on it.\n";

/**
 * What the source reads for a repository: one GET of its releases, at the page size that holds a long history.
 * @param repository the repository, as `owner/name`
 */
const releasesPath = (repository: string) => `repos/${repository}/releases?per_page=100`;

/**
 * The REST documents the fake code host holds for these answers: each repository answers with its list, or is refused (an `Error` answer) for that repository alone.
 * @param answers each repository's list, or the `Error` it is refused with
 */
const documentsOf = (answers: Record<string, unknown>) => Object.fromEntries(Object.entries(answers).map(([repository, answer]) => [releasesPath(repository), answer]));

const baselined = () => new Set([baselineKey(REPO)]);

/**
 * Each answer becomes what GitHub lists next, and one pass reads it.
 * @param run the watcher whose passes are run
 * @param answers the lists GitHub holds, one per pass
 */
async function passOver(run: ReturnType<typeof watcher>, answers: Record<string, unknown>[]) {
  for (const answer of answers) {
    run.set(answer);
    await run.pass();
  }
}

/**
 * A watcher run on a clock the test owns, over a ledger file that persists between its passes, reading through the real reader of the watch over the fake code host's world (which holds the answers).
 * @param answers each repository's list, or the `Error` it is refused with
 * @param repos the repositories the watch reads, `REPO` by default
 */
function watcher(answers: Record<string, unknown>, repos = [REPO]) {
  let at = NOW;
  const provider = createFakeProvider();
  const github = githubOverWorld(documentsOf(answers));
  const logged: string[] = ([]);
  const ledger = createLedger({ path: join(freshDirectory(), "ledger.jsonl"), now: () => at });
  return {
    provider, github, logged, ledger,
    set: (next: Record<string, unknown>) => github.hold(documentsOf(next)),
    pass: async () => {
      at += MINUTE;
      return runWatch({ milestonesPath: null, failureLogPath: null, github: { ...unreadGithub(), api: github.api }, provider, ledger, now: () => at, repo: "a11ign/a11ign", summary: null, releaseRepos: repos, sources: [RELEASES], log: (line) => { logged.push(line); } });
    },
    ledgerKeys: () => ledger.read().map((line) => `${line.key}|${line.status}`),
  };
}

describe("firstSentence", () => {
  test("the real v0.7.8 notes: the hash, the heading, the list marker and the backticks are gone, and the sentence ends at the first full stop", () => {
    const sentence = firstSentence(REAL_BODY);
    assert.ok(sentence.startsWith("The isolation gate's copy skips an @a11ign/* dependency that has no sibling directory"), sentence);
    assert.ok(sentence.includes("(^0.1.0, ~0.1.0)"), "the version ranges' dots did not end the sentence");
    assert.ok(sentence.length <= 240 && sentence.endsWith("…"), "a long sentence is cut at a word and marked");
    assert.ok(!/[`]|7105923/.test(sentence));
  });

  test("a version number's dots do not end the sentence, and a sentence that is short is not cut or marked", () => {
    assert.equal(firstSentence("### Minor Changes\n\n- deadbeef: Pins `0.1.0` as the floor. Then the second sentence."), "Pins 0.1.0 as the floor.");
  });

  test("empty notes, no notes, and notes that are only headings say nothing, and never a guess", () => {
    for (const notes of ["", "   \n\n", null, undefined, "### Patch Changes\n\n"]) assert.equal(firstSentence(notes), "", JSON.stringify(notes));
  });

  test("a lone asterisk or underscore is a word, and a bold pair is not", () => {
    assert.equal(firstSentence("- Fixes **the** `snake_case` glob `@a11ign/*`."), "Fixes the snake_case glob @a11ign/*.");
  });

  test("a link keeps its words and loses its address", () => {
    assert.equal(firstSentence("- See [the guide](https://example.com/guide) for the new flag."), "See the guide for the new flag.");
  });
});

describe("observeReleases", () => {
  test("(1) two new releases yield two events, the oldest first, each carrying package, version, the first sentence and the release page", async () => {
    const listed = [release("v0.7.2"), release("v0.7.1")];
    const { events, notes, cannotAsk } = await observeReleases({ repos: [REPO], listReleases: () => listed, seen: baselined() });
    assert.deepEqual(events.map((event) => event.key), [releaseKey(REPO, "v0.7.1"), releaseKey(REPO, "v0.7.2")]);
    assert.equal(events[0].text, "agent-org 0.7.1 is out: Change in v0.7.1.");
    assert.equal(events[1].text, "agent-org 0.7.2 is out: Change in v0.7.2.");
    assert.deepEqual(events[0].links, [`https://github.com/${REPO}/releases/tag/v0.7.1`]);
    assert.deepEqual([notes, cannotAsk], [[], []]);
  });

  test("(1) and through the real core: the chairman receives two messages, and a later pass sends nothing more", async () => {
    const run = watcher({ [REPO]: [release("v0.7.1")] });
    await run.pass();
    await passOver(run, [{ [REPO]: [release("v0.7.2"), release("v0.7.1")] }, { [REPO]: [release("v0.7.3"), release("v0.7.2"), release("v0.7.1")] }]);
    await run.pass();
    assert.deepEqual(run.provider.sent.map((message) => message.text.split("\n", 1)[0]), ["agent-org 0.7.2 is out: Change in v0.7.2.", "agent-org 0.7.3 is out: Change in v0.7.3."]);
    assert.ok(run.provider.sent.every((message) => message.text.includes("https://github.com/a11ign/agent-org/releases/tag/v0.7")), "the page is in the message");
    assert.ok(run.provider.sent.every((message) => message.silent !== true), "a release is news, not a silent message");
  });

  test("(2) a release with empty notes says no summary was written, and does not invent one", async () => {
    const listed = [release("v0.7.1", { body: "" }), release("v0.7.2", { body: null }), release("v0.7.3", { body: "### Patch Changes\n" })];
    const { events } = await observeReleases({ repos: [REPO], listReleases: () => listed, seen: baselined() });
    assert.deepEqual(events.map((event) => event.text), [
      "agent-org 0.7.1 is out (no summary was written)", "agent-org 0.7.2 is out (no summary was written)", "agent-org 0.7.3 is out (no summary was written)",
    ]);
  });

  test("(3) a draft and a pre-release yield nothing, beside the release that does", async () => {
    const listed = [release("v0.7.3", { draft: true }), release("v0.7.2", { prerelease: true }), release("v0.7.1")];
    const { events } = await observeReleases({ repos: [REPO], listReleases: () => listed, seen: baselined() });
    assert.deepEqual(events.map((event) => event.key), [releaseKey(REPO, "v0.7.1")], "the control: one release in the same list is told");
    const onlyThose = await observeReleases({ repos: [REPO], listReleases: () => listed.slice(0, 2), seen: baselined() });
    assert.deepEqual(onlyThose.events, []);
  });

  test("(3) a pre-release that is promoted later is told then", async () => {
    const run = watcher({ [REPO]: [release("v0.7.1")] });
    await run.pass();
    run.set({ [REPO]: [release("v0.7.2", { prerelease: true }), release("v0.7.1")] });
    await run.pass();
    assert.equal(run.provider.sent.length, 0);
    run.set({ [REPO]: [release("v0.7.2"), release("v0.7.1")] });
    await run.pass();
    assert.equal(run.provider.sent.length, 1);
  });

  test("(4) on the first run with five existing releases NOTHING is sent and all five are recorded, then the marker", async () => {
    const five = ["v0.7.5", "v0.7.4", "v0.7.3", "v0.7.2", "v0.7.1"].map((tag) => release(tag));
    const { events, notes } = await observeReleases({ repos: [REPO], listReleases: () => five, seen: new Set() });
    assert.deepEqual(events, []);
    assert.deepEqual(notes.map((note) => note.key), [..."12345".split("").map((n) => releaseKey(REPO, `v0.7.${n}`)), baselineKey(REPO)]);
    assert.match(notes.at(-1)?.reason ?? "", /5 releases recorded as seen and none told/);

    const control = await observeReleases({ repos: [REPO], listReleases: () => five, seen: baselined() });
    assert.equal(control.events.length, 5, "the control: the same five, once the repository has been read, are five events");
  });

});

describe("observeReleases", () => {
  test("(4) through the real core: nothing is sent, the ledger holds five records and the marker, and the log says so ONCE", async () => {
    const five = ["v0.7.5", "v0.7.4", "v0.7.3", "v0.7.2", "v0.7.1"].map((tag) => release(tag));
    const run = watcher({ [REPO]: five });
    await run.pass();
    await run.pass();
    assert.deepEqual(run.provider.sent, []);
    assert.equal(run.ledgerKeys().length, 6);
    assert.ok(run.ledgerKeys().includes(`${baselineKey(REPO)}|invalid`));
    assert.equal(run.logged.filter((line) => line.startsWith(`${baselineKey(REPO)}:`)).length, 1, "said once, not once per tick");
    assert.equal(seenKeys(run.ledger.read()).size, 6);
  });

  test("(4) a repository with NO release yet is still baselined, so its first real release is told and not mistaken for history", async () => {
    const run = watcher({ [REPO]: [] });
    await run.pass();
    assert.deepEqual(run.ledgerKeys(), [`${baselineKey(REPO)}|invalid`]);
    run.set({ [REPO]: [release("v0.1.1")] });
    await run.pass();
    assert.equal(run.provider.sent.length, 1);
  });

  test("(5) the same release twice yields one message, in one list and across ticks", async () => {
    const run = watcher({ [REPO]: [release("v0.7.1")] });
    await run.pass();
    await passOver(run, [{ [REPO]: [release("v0.7.2"), release("v0.7.2"), release("v0.7.1")] }]);
    await run.pass();
    assert.equal(run.provider.sent.length, 1);
    assert.equal(run.ledgerKeys().filter((entry) => entry === `${releaseKey(REPO, "v0.7.2")}|sent`).length, 1);
  });

  test("(6) a failed read yields cannot-ask, no event and NO baseline, never a cleared", async () => {
    const down = new Error("gh: HTTP 502");
    const { events, notes, cannotAsk } = await observeReleases({ repos: [REPO], listReleases: () => { throw down; }, seen: new Set() });
    assert.deepEqual([events, notes], [[], []]);
    assert.deepEqual(cannotAsk, [{ source: `release:${REPO}`, reason: "Error: gh: HTTP 502" }]);
    const notAList = await observeReleases({ repos: [REPO], listReleases: () => ({ message: "Not Found" }), seen: new Set() });
    assert.equal(notAList.cannotAsk.length, 1, "an answer that is not a list is a read that failed");
  });

  test("(6) through the watcher: the failure is logged, the other repository is still read, and the failed one is the first run when it comes back", async () => {
    const run = watcher({ [REPO]: new Error("gh: HTTP 502"), [OTHER]: [release("v0.1.1")] }, [REPO, OTHER]);
    await run.pass();
    assert.ok(run.logged.some((line) => line.includes(`cannot-ask release:${REPO}: Error: gh: HTTP 502`)), run.logged.join("\n"));
    assert.deepEqual(run.ledgerKeys().filter((entry) => entry.startsWith("release")), [`${releaseKey(OTHER, "v0.1.1")}|invalid`, `${baselineKey(OTHER)}|invalid`]);
    run.set({ [REPO]: [release("v0.7.1")] });
    await run.pass();
    assert.equal(run.provider.sent.length, 0, "the repository's history is baselined when it is first read, not told");
    assert.ok(run.ledgerKeys().includes(`${baselineKey(REPO)}|invalid`));
  });

  test("the read is one GET of the repository's releases, at the page size that holds a long history", async () => {
    const run = watcher({ [REPO]: [] });
    await run.pass();
    assert.deepEqual(run.github.calls, [releasesPath(REPO)]);
    assert.doesNotThrow(() => assertReadOnlyGh(["api", run.github.calls[0]]));
    assert.throws(() => assertReadOnlyGh(["api", `repos/${REPO}/releases`, "-X", "POST"]), /reads only/);
    assert.throws(() => assertReadOnlyGh(["api", `repos/${REPO}/releases/1`, "-f", "name=x"]), /reads only/);
  });
});

describe("declaredCodeRepos", () => {
  test("is every code repository the project declares, once each, and nothing malformed", () => {
    const root = freshDirectory();
    mkdirSync(join(root, ".agent-org"));
    writeFileSync(join(root, ".agent-org", "project.json"), JSON.stringify({
      code: [{ key: "", repo: "a11ign/a11ign" }, { key: "agent-org", repo: REPO }, { key: "again", repo: REPO }, { key: "bad", repo: "not-a-repo" }, { key: "none" }],
    }));
    assert.deepEqual(declaredCodeRepos(root), ["a11ign/a11ign", REPO]);
  });

  test("HEY-2: handed the checkout, reads the declaration in the settings folder the host file names for it", () => {
    const checkout = freshDirectory();
    const settings = freshDirectory();
    mkdirSync(join(settings, ".agent-org"));
    writeFileSync(join(settings, ".agent-org", "project.json"), JSON.stringify({ code: [{ key: "", repo: REPO }] }));
    const host = join(freshDirectory(), "host.json");
    writeFileSync(host, JSON.stringify({ projects: [{ id: "widgets", checkout, settings }] }));
    assert.deepEqual(underHost(host, () => declaredCodeRepos(checkout)), [REPO]);
  });
});

/** `read`'s answer with `ATOMAUT_HOST` naming `host`, the variable restored to `before` (its value now) afterwards. */
function underHost<T>(host: string, read: ReadOf<T>, before = process.env.ATOMAUT_HOST): T {
  try {
    process.env.ATOMAUT_HOST = host;
    return read();
  } finally {
    if (before === undefined) delete process.env.ATOMAUT_HOST;
    else process.env.ATOMAUT_HOST = before;
  }
}
