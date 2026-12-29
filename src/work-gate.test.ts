/**
 * The gate asks GitHub for no row twice: a label's list is made from the open list when that list is COMPLETE and names every field the label's read asks for, and a read GitHub says is unchanged costs no point.
 * A full open list may have been cut, so nothing is made from it. The rehearsal answers `[]`, which is no connection, and a reader turns that into `null` and not into a crash.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { READY_LABEL } from "./claims/claim-labels.ts";
import { present } from "./lib/present.ts";
import { connectionOfSelected, readsRowsByLabel } from "./packaging/row-state/rows-by-label-fixtures.ts";
import { BACKLOG_LABEL, NEEDS_CHAIRMAN_LABEL } from "./project/project-vocabulary.ts";
import { readRowsByLabel } from "./ticket-port/rows-by-label.ts";
import type { RepositoryCall } from "./work-gate.types.ts";
import type { GhRun } from "./work-gate/index.types.ts";
import { readWithFirstWaveTogether } from "./work-gate/reads/read-memo-and-exit/first-wave-batch.ts";
import { OPEN_ROWS_LIMIT } from "./work-gate/reads/read-memo-and-exit/open-rows-reads.ts";

const row = (number: number, labels: string[]) => ({
  number, title: `row ${number}`, labels: labels.map((name) => ({ name })), body: "## Region\n\n```\nsrc/x.ts\n```\n", blockedBy: [], milestone: null,
  updatedAt: "2026-10-10T12:00:00Z", subIssuesSummary: { total: 0, completed: 0, percentCompleted: 0 },
  createdAt: `2026-10-09T12:${String(60 - Math.min(number, 59)).padStart(2, "0")}:00Z`,
});

/** Open rows, newest first, as `gh issue list` orders them. */
const FIXTURE = [row(9, [READY_LABEL]), row(8, [BACKLOG_LABEL]), row(7, [NEEDS_CHAIRMAN_LABEL]), row(6, []), row(5, [BACKLOG_LABEL, "lane:any"]), row(4, [READY_LABEL, BACKLOG_LABEL]), row(3, [])];

/**
 * The server's two answers: `gh issue list --state open --limit N --json F` (the whole list; the page size and the fields are GitHub's) and, since #5050, the by-label
 * CONNECTION read (`repository.issues(labels:)`, which is no search) cut to the fields it selected. `gh issue list --label` is not answered: the gate no longer sends one.
 * @param open the open rows, newest first, as `gh issue list` orders them
 */
function serverSide(open: ReturnType<typeof row>[]): GhRun {
  return (commandArguments: string[]): string => {
    const byLabel = readsRowsByLabel(commandArguments);
    if (byLabel !== null) {
      assert.equal(byLabel.state, "OPEN", `an unexpected by-label read: gh ${commandArguments.join(" ")}`);
      return connectionOfSelected(open.filter((r) => r.labels.some((label) => label.name === byLabel.label)) as never, commandArguments);
    }
    if (commandArguments[0] === "api") return commandArguments.some((a) => a.endsWith("/events")) ? "2026-10-10T11:00:00Z\n" : "";
    assert.deepEqual(commandArguments.slice(0, 2), ["issue", "list"], `an unexpected call: gh ${commandArguments.join(" ")}`);
    assert.ok(!commandArguments.includes("--label") && !commandArguments.includes("--search"), `a SEARCH-backed list is no longer asked (#5050): gh ${commandArguments.join(" ")}`);
    const at = (flag: string) => commandArguments[commandArguments.indexOf(flag) + 1];
    const fields = at("--json").split(",");
    const rows = open.slice(0, Number(at("--limit")));
    return JSON.stringify(rows.map((r) => Object.fromEntries(fields.map((f) => [f, Reflect.get(r, f)]))));
  };
}

/**
 * A `batch` that answers as the server does and keeps what it was asked.
 * @param server answers one call's arguments with its stdout
 */
function countingBatch(server: GhRun) {
  const asked: string[][] = [];
  const batch = (calls: RepositoryCall[]) => {
    for (const call of calls) asked.push(call.args);
    return calls.map((call) => ({ stdout: server(call.args) }));
  };
  return { asked, batch };
}

/**
 * The by-label read of one lane, or `null` when the read is refused: a read asking for a field the open list does not carry is not folded.
 * @param select the fields the read asks for
 * @param read answers one call's arguments with its stdout
 */
const byLabel = (select: string, read: GhRun) => {
  try { return readRowsByLabel({ label: BACKLOG_LABEL, state: "OPEN", select, run: read }); } catch { return null; }
};

/**
 * The open list and the two by-label reads of test (1c), each answered by `read`.
 * @param read answers one call's arguments with its stdout
 */
const wave = (read: GhRun) => ({
  open: read(["issue", "list", "--state", "open", "--limit", String(OPEN_ROWS_LIMIT), "--json", "number,labels"]),
  narrower: byLabel("number assignees", read),
  same: byLabel("number", read),
});

test("(1c) a read that asks for a field the open list does not carry is not folded", () => {
  const server = serverSide(FIXTURE.map((r) => ({ ...r, assignees: [] })));
  const { asked, batch } = countingBatch(server);
  const answered = readWithFirstWaveTogether(wave, { run: server, batch });
  assert.equal(asked.length, 2, `the open list and the read with the extra field; the read of \`number\` alone is made from the list: ${asked.map((a) => a.join(" ")).join(" | ")}`);
  assert.deepEqual(asked.map((a) => readsRowsByLabel(a) !== null), [false, true], "the one by-label read sent is the one the list could not answer");
  assert.ok((answered.narrower ?? []).length > 0 && present(answered.narrower, "the rows the narrower read answered").every((r) => "assignees" in r && Array.isArray(r.assignees)), "POSITIVE CONTROL: the sent read has the field the list lacks");
  assert.deepEqual(answered.same, [{ number: 8 }, { number: 5 }, { number: 4 }], "and the folded one is the list's backlog rows, newest first");
});
