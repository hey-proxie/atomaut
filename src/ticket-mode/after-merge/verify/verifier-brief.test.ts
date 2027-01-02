import assert from "node:assert/strict";
import { test } from "node:test";

import { check } from "../verify.test.support.ts";
import { verifierBriefSections } from "./verifier-brief.ts";

test("HEY-412: the verifier's brief names the planted failure as the one change it may make, what its exits mean, and that its errors are not noise", () => {
  const brief = verifierBriefSections(check("HEY-364#1", { runner: "agent", line: "A planted failure of a unit shows within a minute." }), "/d");
  const paragraph = brief.split("\n").find((line) => line.includes("`atomaut ticket:plant-failure`")) ?? "";
  for (const words of ["The one change you may make", "for a line that asks for a planted failure", "Exit 1: the check fails", "end `cannot-run-here` with `needs: \"plant-failing-unit\"`",
    "Errors of `atomaut-planted-failure-` units are the plant, not noise the line counts"]) {
    assert.ok(paragraph.includes(words), words);
  }
});

test("HEY-15: the verifier's brief says how to read a ticket's card, and that the read changes nothing", () => {
  const brief = verifierBriefSections(check("A11-179#1", { runner: "agent", line: "The card of an unreviewed run does not read Ready to merge." }), "/d");
  assert.ok(brief.includes("run `atomaut ticket:card <KEY>`"), "the command");
  assert.ok(brief.includes("It is read-only"), "and that it only reads");
});

test("HEY-17: the verifier's brief says how to ask which UI the board serves, and that the read changes nothing", () => {
  const brief = verifierBriefSections(check("A11-202#1", { runner: "agent", line: "The board's `/` is Atomaut after its auto-update." }), "/d");
  const paragraph = brief.slice(brief.indexOf("run `atomaut ticket:ui-served`"));
  assert.ok(brief.includes("run `atomaut ticket:ui-served`"), "the command");
  assert.ok(paragraph.split("\n\n", 1)[0].includes("It is read-only"), "and that it only reads, in the same paragraph");
});

test("HEY-354: the verifier's brief says the board posts its evidence line, that figures asked for on the ticket go in it, and that it still posts nothing", () => {
  const brief = verifierBriefSections(check("HEY-281#1", { runner: "agent", line: "Before and after figures from a live board are on this ticket." }), "/d");
  for (const words of ["When the check closes, the board posts your evidence line on the ticket.",
    "where the line or its `Evidence:` asks for figures or command output on the ticket, take them yourself, put them in that line and judge the check on them",
    "do not fail it because no other comment holds them", "Something you cannot take now, such as a \"before\" figure, is still looked for on the ticket.",
    "A line that checks whether the product or another run posted something is still judged on that post.",
    "You still post nothing yourself.", "open no pull request, post nothing,"]) {
    assert.ok(brief.includes(words), words);
  }
});

test("HEY-470: the verifier's brief names an example that only reads and one that needs work", () => {
  const brief = verifierBriefSections(check("A11-1#1", { runner: "agent" }), "/d");
  for (const words of ["\"the doctor on this host shows one version\" only reads", "\"Two recordings of the start page on the new release show no blank frame\", with no recording made yet, needs work", "{ \"kind\": \"needs-work\", \"ticket\": ", "that is `needs-work`", "one of six outcomes"]) assert.ok(brief.includes(words), words);
  assert.ok(!brief.includes("Work other checks already wait on") && !brief.includes("was done by"));
});

test("HEY-470: the brief lists the titles of open work and names the ticket that did this check's work", () => {
  const done = check("A11-1#1", { runner: "agent", work: { title: "Record it", from: "plan", doneBy: "HEY-9" } });
  const brief = verifierBriefSections(done, "/d", ["Capture each reader"]);
  assert.match(brief, /The work this check needed \(Record it\) was done by HEY-9: read that ticket and the result it records first\. A second `needs-work` closes the check failed\./);
  assert.match(brief, /give `needs-work` exactly that title, so they share its ticket:\n\n- Capture each reader\n/);
});

test("HEY-469: the verifier's brief says how to name the event, and that the latest time still stands", () => {
  const brief = verifierBriefSections({ id: "HEY-33#1", key: "HEY-33", url: null, line: "x", owner: null, runner: "agent", listedAt: 1, state: "open" }, "/d");
  assert.match(brief, /name it too in `waitsFor`/);
  assert.match(brief, /at `readAgainAt` at the latest, so still give it/);
  assert.match(brief, /"waitsFor": \{ "pullRequest": "https:\/\/github\.com\//);
});

test("HEY-491: the verifier's brief says a run by hand is recorded with record_check, and its evidence asks for no raw POST", () => {
  const brief = verifierBriefSections(check("A11-310#1", { runner: "agent" }), "/d");
  assert.ok(brief.includes("A person who runs such a check by hand records it with the board MCP server's `record_check` (`id`, `result`, `evidence`, `confirm: true`), so your evidence never asks for a raw POST; you do not call it yourself."));
});

test("HEY-582: the verifier's brief names the journal search, and that nothing found with exit 3 is cannot-run-here, never passed", () => {
  const brief = verifierBriefSections(check("HEY-535#1", { runner: "agent", line: "No hold in 24 h of agents' journal." }), "/d");
  const paragraph = brief.split("\n").find((line) => line.includes("`atomaut ticket:journal")) ?? "";
  for (const words of ["`atomaut ticket:journal --host=<name> --match=<text> --since=<time>`", "Exit 3", "means the store holds no such line", "cut to 32 characters", "nothing found with exit 3 is cannot-run-here", "never `passed`"]) {
    assert.ok(paragraph.includes(words), words);
  }
});

test("HEY-613: the verifier's brief says how to read a run log, that the read only reads and needs no sqlite3, how much is kept, and what another database is named", () => {
  const brief = verifierBriefSections(check("HEY-43#1", { runner: "agent", line: "The next run that declared a wait was woken." }), "/d");
  const paragraph = brief.split("\n").find((line) => line.includes("`atomaut ticket:run-log <KEY>`")) ?? "";
  for (const words of ["`atomaut ticket:run-log --kind=<kind>`", "`--since=<ISO time>` and `--json`", "The hook lets it through, and it only reads", "no board key and no `sqlite3`", "last 200 events", "the 50 that ended most recently",
    "oldest first, so narrow a long one with `--since`", "another database, which this host cannot read", "`needs` naming that database", "not `sqlite3`"]) {
    assert.ok(paragraph.includes(words), words);
  }
});

test("HEY-613: a check routed for want of sqlite3 is not told that its runner has the program", () => {
  const routed = check("HEY-43#1", { runner: "agent", needs: { capability: "sqlite3", why: "x", routedTo: "this host's verifier run" } });
  assert.ok(verifierBriefSections(routed, "/d").includes("an earlier run found this host lacks `sqlite3`; the board sent the check to this host's verifier run, which has a way to do what it lacked."));
});

test("HEY-653: the brief says how to read another host's doctor rows, when a day's row counts, and that a missing one never passes", () => {
  const brief = verifierBriefSections(check("HEY-595#1", { runner: "agent" }), "/d");
  for (const words of ["`atomaut ticket:journal --host=<name> --match=\"doctor row: <the row's name>\" --since=<time>`", "counts only when logged after that day ended",
    "A row you did not find is `cannot-run-here` (`needs: \"<host>-doctor\"`", "or `read-again`, never `passed`"]) assert.ok(brief.includes(words), words);
});

test("HEY-717: the brief says how to read another host's run scope figures, how two lines give a span, and that a missing one never passes", () => {
  const brief = verifierBriefSections(check("HEY-676#1", { runner: "agent", line: "Measured on agents." }), "/d");
  for (const words of ["`atomaut ticket:journal --host=<name> --match=\"scope figures: host \" --since=<time>`", "`--match=\"scope figures: run \"`",
    "two lines of one scope (one `since=`), 5 minutes apart, give the figures for that span",
    "A line you did not find is `cannot-run-here` (`needs: \"<host>-cgroup-files\"`", "or `read-again`, never `passed`"]) assert.ok(brief.includes(words), words);
});
