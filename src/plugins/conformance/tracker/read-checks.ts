// @ts-check
/** The checks of the optional reads. */

import { expect, isObject, isString } from "../suite.ts";
import type { Conditional } from "../suite.types.ts";
import type { Subject } from "../tracker.types.ts";
import { expectMap, optional, throws } from "./conditional-checks.ts";
import type { ChangedTicketKey, TicketTextRead } from "./read-checks.types.ts";
import { expectLabelledTicket } from "./ticket-shape.ts";

/**
 * The optional checks that leave every ticket as they found it: each skipped for a tracker without what it calls.
 */
export const READ_CHECKS: Readonly<Record<string, Conditional<Subject>>> = {
  "viewer names the person whose key this is": optional("viewer", async ({ source }) => {
    const name = await source.viewer();
    expect(isString(name) && name !== "", "viewer() must resolve a name");
  }),
  "me names the person by id and name": optional("me", async ({ source }) => {
    const me = await source.me();
    expect(isObject(me) && isString(me.id) && isString(me.name), "me() must resolve { id, name }");
  }),
  "people counts who holds the open tickets": optional("people", async ({ source }) => {
    const held = await source.people();
    expect(isObject(held) && Array.isArray(held.people) && typeof held.unassigned === "number" && typeof held.total === "number", "people() must resolve { people, unassigned, total }");
  }),
  "scoped pages a scope's tickets": optional("scoped", async ({ source }) => {
    const page = await source.scoped("anyone", null);
    expect(isObject(page) && Array.isArray(page.tickets) && (page.next === null || isString(page.next)), "scoped() must resolve { tickets, next }, with next null at the end");
  }),
  "labelled lists tickets that have not started, each as the board reads a ticket": optional("labelled", async ({ source }) => {
    const found = await source.labelled("Ticket mode");
    expect(Array.isArray(found), "labelled() must resolve a list");
    for (const [index, ticket] of found.entries()) expectLabelledTicket(ticket, index);
  }),
  "projects lists the open projects by id and name": optional("projects", async ({ source }) => {
    const listed = await source.projects();
    expect(Array.isArray(listed) && listed.every((project) => isObject(project) && isString(project.id) && isString(project.name)), "projects() must resolve [{ id, name }]");
  }),
  "projectPage pages a project's tickets": optional("projectPage", async ({ source }) => {
    const page = await source.projectPage("no-such-project", null);
    expect(isObject(page) && Array.isArray(page.tickets) && (page.next === null || isString(page.next)), "projectPage() must resolve { tickets, next }, with next null at the end");
  }),
  "search of no words finds nothing": optional("search", async ({ source }) => {
    const found = await source.search("  ");
    expect(Array.isArray(found) && found.length === 0, "search() of no words must resolve [] without asking the tracker for everything");
  }),
  "stateTypes answers a Map of the keys it knows": optional("stateTypes", async ({ source, probe }) => {
    const types = await expectMap(source.stateTypes([probe.known, probe.missing]), "stateTypes()");
    expect(isString(types.get(probe.known)), `stateTypes() must name the state type of ${probe.known}`);
    expect(!types.has(probe.missing), `stateTypes() must leave out ${probe.missing}, which the tracker has none of`);
  }),
  "texts answers each key's description and updatedAt, as read gives the description, and leaves out a key with no ticket": optional("texts", async ({ source, probe }) => {
    const texts = await expectMap(source.texts([probe.known, probe.missing]), "texts()");
    const text = texts.get(probe.known) as TicketTextRead | undefined;
    expect(isObject(text) && isString(text.description) && isString(text.updatedAt) && !Number.isNaN(Date.parse(text.updatedAt)), `texts() must give ${probe.known} as { description, updatedAt }, the time an ISO time`);
    const held = await source.read(probe.known);
    expect(text.description === held?.description, `texts() must give the description read(${probe.known}) gives`);
    expect(text.priority === undefined || text.priority === held?.priority, `texts() must give the priority read(${probe.known}) gives, or none`);
    expect(!texts.has(probe.missing), `texts() must leave out ${probe.missing}, which the tracker has none of`);
  }),
  "changedSince answers each ticket updated since a time with its key and ISO updatedAt, and none for a time ahead": optional("changedSince", async ({ source, probe }) => {
    const changed: unknown = await source.changedSince(0);
    expect(Array.isArray(changed) && changed.every((ticket) => isObject(ticket) && isString(ticket.key) && isString(ticket.updatedAt) && !Number.isNaN(Date.parse(ticket.updatedAt))), "changedSince() must resolve [{ key, updatedAt }], the time an ISO time");
    expect((changed as ChangedTicketKey[]).some(({ key }) => key === probe.known), `changedSince(0) must name ${probe.known}`);
    const ahead = await source.changedSince(Date.now() + 24 * 60 * 60_000);
    expect(ahead.length === 0, "changedSince() of a time ahead must resolve []");
  }),
  "readComments answers each comment's author, ISO time and body, and is refused for a key the tracker has none of": optional("readComments", async ({ source, probe }) => {
    const read: unknown = await source.readComments(probe.known);
    expect(isObject(read) && Array.isArray(read.comments) && typeof read.complete === "boolean", "readComments() must resolve { comments, complete }");
    for (const comment of read.comments as unknown[]) {
      expect(isObject(comment) && isString(comment.author) && isString(comment.body) && isString(comment.createdAt) && !Number.isNaN(Date.parse(comment.createdAt)), "readComments() must give each comment as { author, createdAt, body }, the time an ISO time");
    }
    const refused = await throws(() => source.readComments(probe.missing));
    expect(refused, `readComments() must throw for ${probe.missing}, which the tracker has none of`);
  }),
  "detachPlan of a title the ticket has no attachment under changes nothing and is no error": optional("detachPlan", async ({ source, probe }) => {
    const before = await source.read(probe.known);
    await source.detachPlan(probe.known, ["conformance-no-such-plan.md"]);
    await source.detachPlan(probe.known, ["conformance-no-such-plan.md"]);
    const after = await source.read(probe.known);
    expect(JSON.stringify(before?.uploads ?? []) === JSON.stringify(after?.uploads ?? []), "detachPlan must leave the attachments it was not asked to remove as they were");
  }),
  "pullStates answers a Map by key": optional("pullStates", async ({ source, probe }) => {
    await expectMap(source.pullStates([probe.known]), "pullStates()");
  }),
  "blockers answers a Map, leaving out a key with no ticket": optional("blockers", async ({ source, probe }) => {
    const blockers = await expectMap(source.blockers([probe.known, probe.missing]), "blockers()");
    expect(!blockers.has(probe.missing), `blockers() must leave out ${probe.missing}, which the tracker has none of`);
  }),
  "projectSummaries answers a Map, leaving out a key with no project": optional("projectSummaries", async ({ source, probe }) => {
    const summaries = await expectMap(source.projectSummaries([probe.known, probe.missing]), "projectSummaries()");
    expect(!summaries.has(probe.missing), `projectSummaries() must leave out ${probe.missing}`);
  }),
  "keywords name the words a pull request body is read by": {
    applies: ({ source }) => source.keywords !== undefined,
    reason: "the tracker declares no keywords, so it is read by the defaults",
    run: ({ source }) => {
      expect(isString(source.keywords?.closing) && source.keywords.closing !== "" && isString(source.keywords.nonClosing) && source.keywords.nonClosing !== "", "keywords must be { closing, nonClosing }, each a word");
      const { closing, closingWords } = source.keywords;
      expect(closingWords === undefined || (Array.isArray(closingWords) && closingWords.every((word) => isString(word) && word !== "")), "closingWords, when declared, must be a list of words");
      expect(closingWords === undefined || closingWords.some((word) => word.toLowerCase() === closing.toLowerCase()), "closingWords must include the closing keyword, which completes a ticket too");
    },
  },
};
