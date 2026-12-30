// @ts-check
/**
 * A tracker of contract 1.17 or before answers `null` for no project summary and for nobody assigned. It keeps working: core reads both as absent.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { TicketSource } from "../contracts/tracker.types.ts";
import type { Ticket } from "../contracts/tracker-records.types.ts";
import { hasFeatures } from "../has-features.ts";
import { trackerAnswersRead } from "./tracker-answers.ts";

const OLDER = { key: "A-1", title: "t", assignee: null, projectSummary: null, parent: null, project: null } as unknown as Ticket;
const READ = { key: "A-1", title: "t", parent: null, project: null };

const listed = async () => [OLDER];
const paged = async () => ({ tickets: [OLDER], next: null });
const SOURCE = { assigned: listed, read: async (key: string) => (key === "A-1" ? OLDER : null), scoped: paged, projectPage: paged, search: listed, labelled: listed } as unknown as TicketSource;

test("every ticket a tracker answers leaves out what it answered as `null`, in each operation that answers one", async () => {
  const source = trackerAnswersRead(SOURCE);
  assert.ok(hasFeatures(source, "scoped", "projectPage", "search", "labelled"));
  const pages = [await source.scoped("anyone", null), await source.projectPage("p", null)];
  const lists = [await source.assigned(), await source.search("t"), await source.labelled("l")];
  assert.deepEqual([...lists, ...pages.map(({ tickets }) => tickets)], Array.from({ length: 5 }, () => [READ]));
  assert.deepEqual([await source.read("A-1"), await source.read("A-2")], [READ, null]);
});

test("an operation a tracker does not have stays absent", () => {
  const source = trackerAnswersRead({ assigned: listed, read: async () => null } as unknown as TicketSource);
  assert.deepEqual(Object.keys(source).toSorted((first, second) => first.localeCompare(second)), ["assigned", "read"]);
});

test("a tracker written as a class keeps every operation, each still called on the tracker itself", async () => {
  class Tracker {
    readonly listed = [OLDER];
    async assigned() { return this.listed; }
    async me() { return { id: "u", name: String(this.listed.length) }; }
  }
  const source = trackerAnswersRead(new Tracker() as unknown as TicketSource);
  assert.ok(hasFeatures(source, "me"));
  assert.deepEqual([await source.assigned(), await source.me()], [[READ], { id: "u", name: "1" }]);
});
