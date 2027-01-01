/** HEY-690: `check_in` and `board_status` say the line for GitHub's jobs, and that it holds new tickets */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { HostRead } from "../../ticket-mode/board-routes/host-route.types.ts";
import type { GithubLine, OrganisationLine } from "../../ticket-mode/github-line/line.types.ts";
import { githubLines } from "../../ticket-mode/github-line/words.ts";
import { queueOf, REAL_CASES } from "../board/board-cases.test.support.ts";
import { fakeBoard } from "../board/fake-board.test.support.ts";
import { readTools } from "../read-tools.ts";
import { loadLine } from "./host-lines.ts";

const NOW = Date.parse("2027-01-01T15:50:00Z");
const FIGURES = { running: 20, waiting: 108, longestMs: 35 * 60_000, judgedMs: 35 * 60_000 };
const lineOf = (organisation: OrganisationLine): GithubLine => ({ organisations: { a11ign: organisation }, repositories: {}, minutes: 15 });
const HOLDING = { attemptedAt: NOW, readAt: NOW, figures: FIGURES, isHolding: true as const };

test("HEY-690: a held organisation says the figures and what ends the hold", () => {
  assert.deepEqual(githubLines(lineOf(HOLDING)), ["GitHub a11ign: 20 jobs running, 108 waiting, the longest for 35 min: no new ticket starts there until jobs wait under 5 min (read 15:50Z)"]);
});

test("HEY-690: one that holds nothing says the figures alone, and an empty line says no wait", () => {
  assert.deepEqual(githubLines(lineOf({ attemptedAt: NOW, readAt: NOW, figures: { running: 3, waiting: 0, longestMs: 0, judgedMs: 0 } })), ["GitHub a11ign: 3 jobs running, 0 waiting (read 15:50Z)"]);
});

test("HEY-690: a reading that fails says since when, with the last figures and the hold; before any it says not read yet", () => {
  assert.deepEqual(githubLines(lineOf({ ...HOLDING, attemptedAt: NOW + 60_000, isUnread: true })),
    ["GitHub a11ign: not read since 15:50Z; then 20 jobs running, 108 waiting, the longest for 35 min: no new ticket starts there until jobs wait under 5 min"]);
  assert.deepEqual(githubLines(lineOf({ attemptedAt: NOW, isUnread: true })), ["GitHub a11ign: not read yet"]);
});

test("HEY-690: the load line, which check_in and board_status print, carries it", () => {
  const host = { load: [1, 1, 1], cores: 16, githubLine: lineOf(HOLDING) } as unknown as HostRead;
  assert.match(loadLine(host, NOW), /^Host: load 1\.0 \(1 min\) of 16 cores\nGitHub a11ign: 20 jobs running, 108 waiting/);
});

test("HEY-690: board_status says that the line for GitHub's jobs holds new tickets, with the figures", async () => {
  const board = fakeBoard({ "GET /api/queue": queueOf(REAL_CASES), "GET /api/host": { load: [1, 1, 1], cores: 16, services: [], update: { kind: "absent" }, githubLine: lineOf(HOLDING) } });
  const status = readTools({ board, now: () => NOW }).find((tool) => tool.name === "board_status");
  const answer = await status?.call({});
  assert.match(answer?.text ?? "", /\nGitHub a11ign: 20 jobs running, 108 waiting, the longest for 35 min: no new ticket starts there/);
});
