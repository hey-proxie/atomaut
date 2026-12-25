// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the tracker is an object in memory; nothing is sent
/**
 * HEY-265: an open ticket covers a finding whose title is like its own, at a threshold no two different real titles reach
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeTicket } from "../../plugins/fakes/tracker.ts";
import type { TicketSource } from "../ticket-source/source.ts";
import { REAL_HELD } from "./held-titles.test.support.ts";
import { alikeTicket, coveringOf } from "./same-defect.ts";

const PNPM_RUNS = new Set(["HEY-28", "HEY-110", "HEY-128", "HEY-130"]);
const ticketsOf = (skipped: number) => REAL_HELD.map(({ title }, index) => ({ key: `T-${index}`, title })).filter(({ key }) => key !== `T-${skipped}`);
const isPnpm = (runKey: string | null): boolean => runKey !== null && PNPM_RUNS.has(runKey);
const heldTitles = REAL_HELD.map(({ title }) => title);
const TITLE = "fix(sweep): the page sweep skips the first element of every page";
const REWORDED = "The page sweep skips a page's first element on every run";

test("HEY-265: no real title covers another, but within the known group of the pnpm 12 findings, whether all are weighed or the two alone", () => {
  const wrong = REAL_HELD.flatMap(({ title, runKey }, index) => {
    const alone = ticketsOf(index).map((ticket) => alikeTicket({ title, runKeys: [], heldTitles: [] }, [ticket]));
    const found = [alikeTicket({ title, runKeys: [], heldTitles }, ticketsOf(index)), ...alone].filter((key) => key !== null);
    return found.filter((key) => !(isPnpm(runKey) && isPnpm(REAL_HELD[Number(key.slice(2))].runKey))).map((key) => `${title} ~ ${key}`);
  });
  assert.deepEqual(wrong, []);
});

test("HEY-265: a reworded title is alike, and the finder's own ticket never is", () => {
  assert.equal(alikeTicket({ title: REWORDED, runKeys: ["A-1"], heldTitles }, [{ key: "A-2", title: TITLE }]), "A-2");
  assert.equal(alikeTicket({ title: REWORDED, runKeys: ["A-2"], heldTitles }, [{ key: "A-2", title: TITLE }]), null);
});

const say = (): void => {};

test("HEY-265: a ticket that names the whole title wins over one that is only like it, and a failed search is an unknown", async () => {
  const source = { search: async () => [fakeTicket("A-2", { title: TITLE }), fakeTicket("A-3", { title: "other", description: `seen: ${REWORDED}` })] } as unknown as TicketSource;
  const compared = { title: REWORDED, runKeys: [], heldTitles };
  assert.deepEqual(await coveringOf({ source, at: 0 }, say, compared), { state: "covered", key: "A-3" });
  const failing = { search: async () => { throw new Error("503"); } } as unknown as TicketSource;
  assert.deepEqual(await coveringOf({ source: failing, at: 0 }, say, compared), { state: "unknown" });
});
