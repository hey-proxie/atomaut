/**
 * HEY-265: an open ticket covers a finding whose title is like its own, at a threshold no two different real titles reach
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import { testEach } from "../../../lib/test-each.ts";
import type { SearchOptions, Ticket } from "../../../plugins/contracts/tracker-records.types.ts";
import { fakeTicket } from "../../../plugins/fakes/tracker.ts";
import { REAL_HELD } from "../held/held-titles.test.support.ts";
import { placeOf } from "../held/place.ts";
import type { Searching } from "./covering.types.ts";
import { alikeTickets, commentFoundOnce, coveringOf } from "./same-defect.ts";
import type { Answers, Commenting, Compared } from "./same-defect.types.ts";

const PNPM_RUNS = new Set(["HEY-28", "HEY-110", "HEY-128", "HEY-130"]);
const ticketsOf = (skipped: number) => REAL_HELD.map(({ title }, index) => ({ key: `T-${index}`, title })).filter(({ key }) => key !== `T-${skipped}`);
const isPnpm = (runKey: string | null): boolean => runKey !== null && PNPM_RUNS.has(runKey);
const heldTitles = REAL_HELD.map(({ title }) => title);
const TITLE = "fix(sweep): the page sweep skips the first element of every page";
const REWORDED = "The page sweep skips a page's first element on every run";
const keyOfFirst = (compared: Compared, open: readonly Pick<Ticket, "key" | "title">[]): string | null => alikeTickets(compared, open).at(0)?.key ?? null;

test("HEY-265: no real title covers another, but within the known group of the pnpm 12 findings, whether all are weighed or the two alone", () => {
  const wrong = REAL_HELD.flatMap(({ title, runKey }, index) => {
    const alone = ticketsOf(index).map((ticket) => keyOfFirst({ title, runKeys: [], heldTitles: [] }, [ticket]));
    const found = [keyOfFirst({ title, runKeys: [], heldTitles }, ticketsOf(index)), ...alone].filter((key) => key !== null);
    return found.filter((key) => !(isPnpm(runKey) && isPnpm(REAL_HELD[Number(key.slice(2))].runKey))).map((key) => `${title} ~ ${key}`);
  });
  assert.deepEqual(wrong, []);
});

test("HEY-265: a reworded title is alike, and the finder's own ticket never is", () => {
  assert.equal(keyOfFirst({ title: REWORDED, runKeys: ["A-1"], heldTitles }, [{ key: "A-2", title: TITLE }]), "A-2");
  assert.equal(keyOfFirst({ title: REWORDED, runKeys: ["A-2"], heldTitles }, [{ key: "A-2", title: TITLE }]), null);
});

const say = (): void => {};

test("HEY-265: a ticket that names the whole title wins over one that is only like it, and a failed search is an unknown", async () => {
  const source = { search: async () => [fakeTicket("A-2", { title: TITLE }), fakeTicket("A-3", { title: "other", description: `seen: ${REWORDED}` })] } as unknown as Searching;
  const compared = { title: REWORDED, runKeys: [], heldTitles };
  assert.deepEqual(await coveringOf({ source, at: 0 }, say, compared), { state: "covered", key: "A-3" });
  const failing = { search: async () => { throw new Error("503"); } } as unknown as Searching;
  assert.deepEqual(await coveringOf({ source: failing, at: 0 }, say, compared), { state: "unknown" });
});

const PLACED = 'In `src/sweep/page.ts` the step "skips the first element" reads `src/sweep/index.ts`.';
const atPlace: Compared = { title: REWORDED, place: placeOf({ title: REWORDED, description: PLACED }), runKeys: ["A-1"], heldTitles: [] };
const ticket = fakeTicket("A-9", { title: "nothing in common at all", description: PLACED });

/** A tracker that answers each search with what `answers` holds for its words and its tickets' `comments`, and records the words it was asked for. */
function searching(answers: Answers, comments: readonly string[] = []) {
  const asked: string[] = [];
  const source = {
    search: async (words: string, options?: SearchOptions) => { if (options?.closed !== true) asked.push(words); return options?.closed === true ? [] : answers(words); },
    readComments: async () => ({ comments: comments.map((body) => ({ body })) }),
  } as unknown as Searching;
  return { asked, tracker: { source, at: 0 } };
}

test("HEY-628: an open ticket at the finding's place covers it, though no word of its title is alike", async () => {
  const { tracker, asked } = searching(() => [ticket]);
  assert.deepEqual(await coveringOf(tracker, say, atPlace), { state: "covered", key: "A-9", alike: true });
  assert.deepEqual(asked, [REWORDED]);
});

testEach("HEY-628: a ticket that holds another finding of the same worker does not cover by place", [
  { name: "it is that worker's own ticket", found: ticket, comments: [], runKeys: ["A-9"] },
  { name: "its text says the worker found it", found: { ...ticket, description: `${PLACED}\n\nFound by A-1's worker outside its ticket's Region.` }, comments: [], runKeys: ["A-1"] },
  { name: "a comment keeps another finding of that worker", found: ticket, comments: ["**another**\n\nFound by A-1's worker outside its ticket's Region."], runKeys: ["A-1"] },
], async ({ found, comments, runKeys }) => {
  const { tracker } = searching(() => [found], comments);
  assert.deepEqual(await coveringOf(tracker, say, { ...atPlace, runKeys }), { state: "clear" });
});

test("HEY-628: a comment that names no finding of the same worker leaves the ticket covering", async () => {
  const { tracker } = searching(() => [ticket], ["a note somebody wrote", "Found by B-7's worker outside its ticket's Region."]);
  const covering = await coveringOf(tracker, say, atPlace);
  assert.equal(covering.state, "covered");
});

test("HEY-628: the comment of this very finding, posted though the tracker answered a failure, still covers it", async () => {
  const { tracker } = searching(() => [ticket], [`**${REWORDED}**\n\nFound by A-1's worker outside its ticket's Region.`]);
  const covering = await coveringOf(tracker, say, atPlace);
  assert.equal(covering.state, "covered");
});

testEach("HEY-628: another finding of the same worker whose title only holds this one's keeps the ticket from covering", [
  { name: "a longer title", heading: `**${REWORDED} on Linux**` },
  { name: "a title that ends with it", heading: `**Again: ${REWORDED}**` },
], async ({ heading }) => {
  const { tracker } = searching(() => [ticket], [`${heading}\n\nFound by A-1's worker outside its ticket's Region.`]);
  assert.deepEqual(await coveringOf(tracker, say, atPlace), { state: "clear" });
});

test("HEY-628: the comment of this very finding is known though the tracker escaped its heading", async () => {
  const { tracker } = searching(() => [ticket], [`**${REWORDED.replace("'", String.raw`\'`)}**\r\n\r\nFound by A-1's worker outside its ticket's Region.`]);
  const covering = await coveringOf(tracker, say, atPlace);
  assert.equal(covering.state, "covered");
});

testEach("HEY-628: a finding is written on a ticket once, and a longer title's comment does not stand for it", [
  { name: "its own comment is there", heading: `**${REWORDED}**`, posted: 0 },
  { name: "only a longer title's comment is there", heading: `**${REWORDED} on Linux**`, posted: 1 },
], async ({ heading, posted }) => {
  const sent: string[] = [];
  const source = { readComments: async () => ({ comments: [{ body: `${heading}\n\nFound by A-1's worker.` }] }), comment: async (_: string, body: string) => { sent.push(body); } } as unknown as Commenting;
  await commentFoundOnce(source, "A-9", { title: REWORDED, description: "Found by A-1's worker.", who: "A-1's worker" });
  assert.equal(sent.length, posted);
});

test("HEY-628: a ticket the title's search does not answer is found by a search for a name, the first that answers it", async () => {
  const names = ["skips the first element", "the second quoted name", "the third quoted name", "the fourth quoted name"];
  const compared: Compared = { ...atPlace, place: { ...present(atPlace.place, "the finding's place"), names } };
  const later = searching(() => []);
  const second = { ...ticket, description: `${PLACED} "the second quoted name"` };
  const hit = searching((words) => (words === names[1] ? [second] : []));
  const covering = await coveringOf(hit.tracker, say, compared);
  assert.equal(covering.state, "covered");
  assert.deepEqual(hit.asked, [REWORDED, names[0], names[1]]);
  assert.deepEqual(await coveringOf(later.tracker, say, compared), { state: "clear" });
  assert.deepEqual(later.asked, [REWORDED, ...names.slice(0, 3)], "at most three names are searched for");
});

test("HEY-628: a ticket that only a search for a name answers is not covered by a like title", async () => {
  const { tracker } = searching((words) => (words === REWORDED ? [] : [fakeTicket("A-2", { title: TITLE })]));
  assert.deepEqual(await coveringOf(tracker, say, atPlace), { state: "clear" });
});

test("HEY-628: a finding with no place is searched for by its title alone, and a failing search for a name is an unknown", async () => {
  const bare = searching(() => []);
  await coveringOf(bare.tracker, say, { ...atPlace, place: undefined });
  assert.deepEqual(bare.asked, [REWORDED]);
  const failing = searching((words) => { if (words !== REWORDED) throw new Error("503"); return []; });
  assert.deepEqual(await coveringOf(failing.tracker, say, atPlace), { state: "unknown" });
});

const untitledPlace: Compared = { title: REWORDED, runKeys: ["A-1"], heldTitles: [] };
const liked = fakeTicket("A-2", { title: TITLE });
const FOUND_BY_A1 = "Found by A-1's worker outside its ticket's Region.";

testEach("HEY-644: a ticket that holds another finding of the same worker does not cover by a like title", [
  { name: "its text says the worker found it", found: { ...liked, description: FOUND_BY_A1 }, comments: [] },
  { name: "a comment keeps another finding of that worker", found: liked, comments: [`**another**\n\n${FOUND_BY_A1}`] },
], async ({ found, comments }) => {
  const { tracker } = searching(() => [found], comments);
  assert.deepEqual(await coveringOf(tracker, say, untitledPlace), { state: "clear" });
});

testEach("HEY-644: a ticket with a like title still covers when no other finding of this worker is on it", [
  { name: "another worker found it", found: { ...liked, description: "Found by B-7's worker." }, comments: ["**another**\n\nFound by B-7's worker."] },
  { name: "the worker's only comment is this very finding's", found: liked, comments: [`**${REWORDED}**\n\n${FOUND_BY_A1}`] },
], async ({ found, comments }) => {
  const { tracker } = searching(() => [found], comments);
  assert.deepEqual(await coveringOf(tracker, say, untitledPlace), { state: "covered", key: "A-2", alike: true });
});

test("HEY-644: a refused like ticket does not end the look: the next one that holds no finding of the worker covers", async () => {
  const { tracker } = searching(() => [{ ...liked, description: FOUND_BY_A1 }, fakeTicket("A-3", { title: TITLE })]);
  assert.deepEqual(await coveringOf(tracker, say, untitledPlace), { state: "covered", key: "A-3", alike: true });
});
