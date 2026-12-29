// @ts-check
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { present } from "../../lib/present.ts";
import { createdKeyOf } from "../../ticket-mode/run-filing/writer.ts";
import type { TicketSource } from "../contracts/tracker.types.ts";
import { PRIORITIES } from "../contracts/tracker-records.ts";
import type { Blocker, Ticket, TrackerWriting } from "../contracts/tracker-records.types.ts";
import type { Offering } from "../has-features.types.ts";
import { expect, hasFunctions, isObject, isString, runChecks } from "./suite.ts";
import type { Conditional, ConformanceResult } from "./suite.types.ts";
import type { AsyncAttempt, ChangedTicketKey, FeatureCheck, FeaturedSubject, FeatureRun, ScratchUse, SetupCheckRun, Subject, SubjectCheck, TicketTextRead, TrackerProbe, WritingCheck } from "./tracker.types.ts";

const REQUIRED_OPERATIONS = ["assigned", "read", "download"] as const;
const TICKET_STRINGS = ["key", "title", "description", "url", "branch", "status", "team"] as const;

/**
 * A ticket the tracker lists as not started, as the board reads it, at its place `index` in the list.
 * @param ticket the ticket the tracker listed
 * @param index its place in the list
 */
function expectLabelledTicket(ticket: Ticket, index: number): void {
  expectTicket(ticket, `labelled()[${index}]`);
  expect(ticket.statusType === undefined || ["backlog", "unstarted"].includes(ticket.statusType), `labelled()[${index}] must not have started or finished, not be ${ticket.statusType}`);
  expect(ticket.createdAt === undefined || (isString(ticket.createdAt) && !Number.isNaN(Date.parse(ticket.createdAt))), `labelled()[${index}].createdAt must be an ISO time when it is given`);
}

/**
 * The claimant the tracker names for the known ticket, read in the same answer as the missing one.
 * @param source the tracker under test
 * @param probe the keys the checks use
 */
async function claimantOf(source: Offering<TicketSource, "claims">, probe: TrackerProbe): Promise<unknown> {
  const claims = await expectMap(source.claims([probe.known, probe.missing]), "claims()");
  return claims.get(probe.known);
}

/**
 * A ticket as the board reads it: its text fields, its order and priority as numbers, and its parent as a key or null.
 * @param value the answer to check
 * @param where the place the answer came from, for the message
 */
function expectTicket(value: unknown, where: string): asserts value is Ticket {
  expect(isObject(value), `${where} is not a ticket object`);
  for (const field of TICKET_STRINGS) expect(isString(value[field]), `${where}.${field} must be text`);
  expect(typeof value.statusOrder === "number", `${where}.statusOrder must be a number`);
  expect(typeof value.priority === "number", `${where}.priority must be a number`);
  expect(value.parent === null || isString(value.parent), `${where}.parent must be a ticket key or null`);
}

/**
 * A check of the one optional feature `name`, skipped for a tracker that has none.
 * @param name the feature the check calls
 * @param run the check, given a subject whose source has the feature
 */
const optional = <Feature extends keyof TicketSource>(name: Feature, run: FeatureRun<Feature>): Conditional<Subject> => needing({ features: [name], reason: `the tracker has no ${name}, which is optional`, run });

/**
 * A check that applies where the source has every one of the features it calls, and the probe names the seed it needs.
 * @param check the check with what it needs and why it is skipped
 */
const needing = <Feature extends keyof TicketSource>(check: FeatureCheck<Feature>): Conditional<Subject> => ({
  applies: (subject) => hasOptional(subject, check.features) && (check.seed === undefined || subject.probe[check.seed] !== undefined),
  reason: check.reason,
  run: (subject) => {
    expect(hasOptional(subject, check.features), `the check applies only when the tracker has ${check.features.join(" and ")}`);
    return check.run(subject);
  },
});

/**
 * Whether the subject's source has every one of `features` as a function, and says so in the subject's type.
 * @param subject the tracker under test and its probe
 * @param features the names of the optional features asked for
 */
const hasOptional = <Feature extends keyof TicketSource>(subject: Subject, features: readonly Feature[]): subject is FeaturedSubject<Feature> => features.every((name) => typeof subject.source[name] === "function");

async function expectMap(promise: Promise<unknown>, what: string): Promise<Map<unknown, unknown>> {
  const value = await promise;
  expect(value instanceof Map, `${what} must resolve a Map`);
  return value;
}

/** Runs `use` with a scratch directory, and removes it: `download` writes into one. */
async function withScratch(use: ScratchUse): Promise<void> {
  const directory = mkdtempSync(join(tmpdir(), "tracker-conformance-"));
  try {
    await use(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

const ALWAYS: Readonly<Record<string, SubjectCheck>> = {
  "assigned lists tickets": async ({ source }) => {
    const tickets = await source.assigned();
    expect(Array.isArray(tickets), "assigned() must resolve a list");
    for (const [index, ticket] of tickets.entries()) expectTicket(ticket, `assigned()[${index}]`);
  },
  "read answers a ticket by its key": async ({ source, probe }) => {
    const ticket = await source.read(probe.known);
    expectTicket(ticket, `read(${probe.known})`);
    expect(ticket.key === probe.known, `read(${probe.known}) answered the ticket ${ticket.key}`);
  },
  "read answers null for a key the tracker has none of": async ({ source, probe }) => {
    expect((await source.read(probe.missing)) === null, `read(${probe.missing}) must resolve null for a key with no ticket, not a guess`);
  },
  "download returns the paths it fetched": async ({ source, probe }) => {
    const ticket = await source.read(probe.known);
    expectTicket(ticket, `read(${probe.known})`);
    await withScratch(async (directory) => {
      const paths = await source.download(ticket, directory);
      expect(Array.isArray(paths) && paths.every(isString), "download() must resolve a list of paths");
    });
  },
};

const declared = (subject: Subject): TrackerWriting => {
  expect(subject.writing !== undefined, "the check applies only when the tracker declares its writing");
  return subject.writing;
};
const withWriting = (run: WritingCheck): Conditional<Subject> => ({
  applies: (subject) => subject.writing !== undefined, reason: "the caller passed no writer tooling (tracker contract 1.1)", run: (subject) => run(declared(subject)),
});

/**
 * What a creation's answer looks like in the shape the tracker declares: the first field, under the wrapper when there is one.
 * @param writing the tracker's writing declaration
 * @param writing.createdKey how the tracker's creation answer names the key
 * @param key the key the answer names
 */
const answerIn = ({ createdKey }: Pick<TrackerWriting, "createdKey">, key: string): unknown => (createdKey.wrapper === null ? { [createdKey.fields[0]]: key } : { [createdKey.wrapper]: { [createdKey.fields[0]]: key } });

const WRITING: Readonly<Record<string, Conditional<Subject>>> = {
  "writing grants the create and attach tools, and its filing pattern covers every one": withWriting((writing) => {
    const filing = new RegExp(writing.filingTools);
    for (const tool of [writing.createTool, ...writing.attachTools]) expect(filing.test(tool), `filingTools must cover the granted tool ${tool}, or a build worker could call it`);
    expect(!writing.attachTools.includes(writing.createTool), "the create tool is not also an attach tool");
  }),
  "writing refuses a creation that names an id, which would update a ticket": withWriting((writing) => {
    expect(writing.refusedInputs.some(({ input }) => input === "id"), "refusedInputs must name `id`: a new-ticket run creates tickets and never updates one (A11-135)");
  }),
  "writing reads a created ticket's key back by the shape it declares": withWriting((writing) => {
    for (const field of writing.createdKey.fields) {
      const shape = { createdKey: { ...writing.createdKey, fields: [field] } };
      expect(createdKeyOf(answerIn(shape, "ABC-1"), writing.createdKey) === "ABC-1", `createdKey must read the key from an answer that names it as ${field}`);
    }
    expect(createdKeyOf({ content: "created" }, writing.createdKey) === null, "an answer with no key reads as none, so the hook refuses to record it");
  }),
  "writing numbers every priority, and none is 0": withWriting((writing) => {
    for (const name of PRIORITIES) expect(Number.isSafeInteger(writing.priorities[name]), `priorities.${name} must be a whole number`);
    expect(writing.priorities.none === 0, "priorities.none must be 0: a ticket the form gave no priority has none");
  }),
};

const CONDITIONAL: Readonly<Record<string, Conditional<Subject>>> = {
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
  "undoAutomaticCompletion answers who completed the ticket, moves back only the integration's completion, and is refused for a key the tracker has none of": optional("undoAutomaticCompletion", async ({ source, probe }) => {
    const undone = await source.undoAutomaticCompletion(probe.known, "undone by the conformance suite");
    expect(isObject(undone) && ["integration", "person", "unknown", "none"].includes(String(undone.by)), "undoAutomaticCompletion() must resolve { reopened, by, note }, by one of integration, person, unknown or none");
    expect(undone.reopened === null || undone.by === "integration", "only a completion by the integration is moved back: reopened is null for every other");
    expect(undone.note === null || isString(undone.note), "the note is text or null");
    const refused = await throws(() => source.undoAutomaticCompletion(probe.missing, "undone by the conformance suite"));
    expect(refused, `undoAutomaticCompletion() must throw for ${probe.missing}, which the tracker has none of`);
  }),
  "updateTicketText writes the fields it is given and no others": optional("updateTicketText", async ({ source, probe }) => {
    const before = await source.read(probe.known);
    expectTicket(before, `read(${probe.known})`);
    await source.updateTicketText(probe.known, { title: `${before.title} (edited)` });
    const after = await source.read(probe.known);
    expectTicket(after, `read(${probe.known})`);
    expect(after.title === `${before.title} (edited)`, "updateTicketText({ title }) must change the title");
    expect(after.description === before.description, "updateTicketText({ title }) must leave the description as it was");
  }),
  "addBlockers records a relation once, and again without error": needing({
    features: ["addBlockers", "blockers"], seed: "other",
    reason: "the tracker has no addBlockers or blockers, or the probe names no second ticket",
    run: async ({ source, probe }) => {
      await source.addBlockers(probe.known, [present(probe.other, "the second ticket named by the probe")]);
      await source.addBlockers(probe.known, [present(probe.other, "the second ticket named by the probe")]);
      const blockers = await expectMap(source.blockers([probe.known]), "blockers()");
      const held = blockers.get(probe.known);
      expect(Array.isArray(held) && held.filter((blocker) => blocker.key === probe.other).length === 1, `${probe.other} must block ${probe.known} exactly once after two calls`);
    },
  }),
  "a blocker's titles, when it gives any, are text for pull requests it links": needing({
    features: ["addBlockers", "blockers"], seed: "other",
    reason: "the tracker has no addBlockers or blockers, or the probe names no second ticket (titles are optional, contract 1.6)",
    run: async ({ source, probe }) => {
      await source.addBlockers(probe.known, [present(probe.other, "the second ticket named by the probe")]);
      const blockers = await expectMap(source.blockers([probe.known]), "blockers()");
      const held = blockers.get(probe.known);
      expect(Array.isArray(held), `blockers() must give ${probe.known} a list of blockers after addBlockers`);
      for (const { key, pulls, titles } of held as readonly Blocker[]) {
        if (titles === undefined) continue;
        expect(Object.entries(titles).every(([url, title]) => Object.hasOwn(pulls, url) && typeof title === "string"), `blockers() must give ${key}'s titles as text keyed by a pull request ${key} links`);
      }
    },
  }),
  "claim records the claimant, claims reads the latest one back, and a repeated claim changes nothing": needing({
    features: ["claim", "claims"],
    reason: "the tracker has no claim or claims, which are optional (contract 1.2)",
    run: async ({ source, probe }) => {
      await source.claim(probe.known, "conformance.a");
      expect(await claimantOf(source, probe) === "conformance.a", `claims() must name conformance.a for ${probe.known} after claim(${probe.known}, "conformance.a")`);
      await source.claim(probe.known, "conformance.a");
      expect(await claimantOf(source, probe) === "conformance.a", "a second claim by the same claimant must leave the latest claim as it was");
      await source.claim(probe.known, "conformance.b");
      expect(await claimantOf(source, probe) === "conformance.b", "claims() must name the LATEST claimant: another claimant's claim replaces it");
      const missingClaims = await expectMap(source.claims([probe.missing]), "claims()");
      expect(!missingClaims.has(probe.missing),`claims() must leave out ${probe.missing}, which the tracker has none of`);
    },
  }),
  "comment posts on a ticket in any state, and is refused for a key the tracker has none of": optional("comment", async ({ source, probe }) => {
    await source.comment(probe.known, "commented by the conformance suite");
    const refused = await throws(() => source.comment(probe.missing, "commented by the conformance suite"));
    expect(refused, `comment() must throw for ${probe.missing}, which the tracker has none of`);
  }),
  "complete finishes a ticket once and leaves a finished one alone": optional("complete", async ({ source, probe }) => {
    await source.complete(probe.known, "completed by the conformance suite");
    if (typeof source.stateTypes === "function") {
      const states = await source.stateTypes([probe.known]);
      expect(states.get(probe.known) === "completed","complete() must move the ticket to a completed state");
    }
    await source.complete(probe.known, "completed again");
  }),
};

/** Whether `attempt` throws. */
async function throws(attempt: AsyncAttempt): Promise<boolean> {
  try {
    await attempt();
    return false;
  } catch {
    return true;
  }
}

/**
 * Contract 1.10's writes (A11-476), and 1.12's removal of a relation (A11-507): a relation `link` made is removed once, a second removal answers that there was none, and `blocks` removed is no longer read back as a
 * blocker. Each is checked only where the source has it. They run after the others, on the tickets the probe names.
 */
const FILING: Readonly<Record<string, Conditional<Subject>>> = {
  "createTicket files a ticket under its parent, in the parent's team, which read gives back with its title": optional("createTicket", async ({ source, probe }) => {
    const parent = await source.read(probe.known);
    expectTicket(parent, `read(${probe.known})`);
    const filed = await source.createTicket({ title: "Filed by the conformance suite", description: "Filed to check the tracker contract.", priority: "none", parent: probe.known });
    expect(isObject(filed) && isString(filed.key) && isString(filed.url) && isString(filed.team) && isString(filed.label), "createTicket() must resolve { key, url, team, label }");
    expect(filed.team === parent.team, `a ticket filed under ${probe.known} must be filed in its team, ${parent.team}, not ${filed.team}`);
    const read = await source.read(filed.key);
    expectTicket(read, `read(${filed.key})`);
    expect(read.title === "Filed by the conformance suite", `read(${filed.key}) must give back the title it was filed with`);
    expect(await throws(() => source.createTicket({ title: "Never filed", description: "", priority: "none", parent: probe.missing })), `createTicket() must throw for a parent the tracker has none of, ${probe.missing}`);
  }),
  "setState to the state a ticket is in writes nothing, and a state its team lacks is refused": optional("setState", async ({ source, probe }) => {
    const ticket = await source.read(probe.known);
    expectTicket(ticket, `read(${probe.known})`);
    const move = await source.setState(probe.known, ticket.status);
    expect(isObject(move) && move.from === ticket.status && move.to === ticket.status, `setState(${probe.known}, ${ticket.status}) must answer { from: ${ticket.status}, to: ${ticket.status} }`);
    expect(await throws(() => source.setState(probe.known, "No state is named this")), "setState() must throw for a state name the ticket's team has none of");
    expect(await throws(() => source.setState(probe.missing, ticket.status)), `setState() must throw for ${probe.missing}, which the tracker has none of`);
  }),
  "link adds a relation once, and is refused for a key the tracker has none of": needing({
    features: ["link"], seed: "other",
    reason: "the tracker has no link, which is optional (contract 1.10), or the probe names no second ticket",
    run: async ({ source, probe }) => {
      const first = await source.link(probe.known, present(probe.other, "the second ticket named by the probe"), "related");
      const second = await source.link(probe.known, present(probe.other, "the second ticket named by the probe"), "related");
      expect(isObject(first) && first.added === true, `link(${probe.known}, ${probe.other}, "related") must answer added: true the first time`);
      expect(isObject(second) && second.added === false, "the same relation made again must answer added: false and write nothing");
      expect(await throws(() => source.link(probe.known, probe.missing, "related")), `link() must throw for ${probe.missing}, which the tracker has none of`);
    },
  }),
  "link of blocks is read back by blockers as a blocker of the other ticket": needing({
    features: ["link", "blockers"], seed: "other",
    reason: "the tracker has no link or blockers, or the probe names no second ticket",
    run: async ({ source, probe }) => {
      await source.link(probe.known, present(probe.other, "the second ticket named by the probe"), "blocks");
      const blockers = await expectMap(source.blockers([present(probe.other, "the second ticket named by the probe")]), "blockers()");
      const held = blockers.get(present(probe.other, "the second ticket named by the probe"));
      expect(Array.isArray(held) && held.filter((blocker) => blocker.key === probe.known).length === 1, `after link(${probe.known}, ${probe.other}, "blocks"), ${probe.known} must block ${probe.other} exactly once`);
    },
  }),
  "unlink removes a relation link made, once, and is refused for a key the tracker has none of": needing({
    features: ["link", "unlink"], seed: "other",
    reason: "the tracker has no unlink, which is optional (contract 1.12), or the probe names no second ticket",
    run: async ({ source, probe }) => {
      await source.link(probe.known, present(probe.other, "the second ticket named by the probe"), "related");
      const first = await source.unlink(probe.known, present(probe.other, "the second ticket named by the probe"), "related");
      const second = await source.unlink(probe.known, present(probe.other, "the second ticket named by the probe"), "related");
      expect(isObject(first) && first.removed === true, `unlink(${probe.known}, ${probe.other}, "related") must answer removed: true after link made it`);
      expect(isObject(second) && second.removed === false, "a relation already removed must answer removed: false and write nothing");
      expect(await throws(() => source.unlink(probe.known, probe.missing, "related")), `unlink() must throw for ${probe.missing}, which the tracker has none of`);
    },
  }),
  "unlink of blocks is read back by blockers as no longer a blocker": needing({
    features: ["link", "unlink", "blockers"], seed: "other",
    reason: "the tracker has no link, unlink or blockers, or the probe names no second ticket",
    run: async ({ source, probe }) => {
      await source.link(probe.known, present(probe.other, "the second ticket named by the probe"), "blocks");
      await source.unlink(probe.known, present(probe.other, "the second ticket named by the probe"), "blocks");
      const blockers = await expectMap(source.blockers([present(probe.other, "the second ticket named by the probe")]), "blockers()");
      const held = (blockers.get(present(probe.other, "the second ticket named by the probe")) ?? []) as readonly Blocker[];
      expect(held.every((blocker) => blocker.key !== probe.known), `after unlink(${probe.known}, ${probe.other}, "blocks"), ${probe.known} must no longer block ${probe.other}`);
    },
  }),
  "search with closed of no words finds nothing": optional("search", async ({ source }) => {
    const found = await source.search("  ", { closed: true });
    expect(Array.isArray(found) && found.length === 0, "search() of no words must resolve [] with closed: true too");
  }),
};

const isCount = (value: unknown): boolean => Number.isSafeInteger(value) && (value as number) >= 0;

/**
 * Contract 1.11's upkeep (A11-535), each checked only where the source has it: the count's and the closed list's shapes, that no ticket listed closed after the time it was asked for, and, where the probe names a closed
 * ticket, that archiving it twice is no error and leaves it read by key and out of the closed list. The archive runs last.
 */
const UPKEEP: Readonly<Record<string, Conditional<Subject>>> = {
  "activeTicketCount answers a count, and a limit or null": optional("activeTicketCount", async ({ source }) => {
    const count = await source.activeTicketCount();
    expect(isObject(count) && isCount(count.active), "activeTicketCount() must resolve { active } as a whole number of tickets");
    expect(count.limit === null || (Number.isSafeInteger(count.limit) && (count.limit as number) > 0), "activeTicketCount()'s limit must be a whole number above 0, or null for a plan with none");
  }),
  "closedTickets lists closed tickets that closed before the time asked, each with its open sub-issues counted": optional("closedTickets", async ({ source }) => {
    const before = Date.now();
    const closed = await source.closedTickets(before);
    expect(Array.isArray(closed), "closedTickets() must resolve a list");
    for (const [index, ticket] of closed.entries()) {
      expect(isObject(ticket) && isString(ticket.key) && typeof ticket.closedAt === "number" && isCount(ticket.openChildren) && (ticket.canceled === undefined || typeof ticket.canceled === "boolean") && (ticket.openRelated === undefined || isCount(ticket.openRelated)), `closedTickets()[${index}] must be { key, closedAt, openChildren }, with canceled, when present, a boolean, and openRelated, when present, a whole number`);
      expect(ticket.closedAt < before, `closedTickets(${before})[${index}], ${ticket.key}, closed at ${ticket.closedAt}, which is not before the time asked`);
    }
  }),
  "archive of a closed ticket leaves it read by key and out of the closed list, and archiving it again is no error": needing({
    features: ["archive"], seed: "closed",
    reason: "the tracker has no archive, which is optional (contract 1.11), or the probe names no closed ticket",
    run: async ({ source, probe }) => {
      const closed = present(probe.closed, "the closed ticket named by the probe");
      await source.archive(closed);
      await source.archive(closed);
      const read = await source.read(closed);
      expectTicket(read, `read(${closed}) after archive`);
      if (typeof source.closedTickets === "function") {
        const listed = await source.closedTickets(Date.now() + 1);
        expect(listed.every(({ key }) => key !== closed), `closedTickets() must leave out ${closed} once it is archived`);
      }
      expect(await throws(() => source.archive(probe.missing)), `archive() must throw for ${probe.missing}, which the tracker has none of`);
    },
  }),
};

/** A name no tracker holds yet for `what` a check creates. */
const newName = (what: string): string => `Conformance ${what} ${Date.now().toString(36)}`;

/** A check of contract 1.14's setup, which `run`s against the team the probe names and writes to it. */
const setupCheck = (run: SetupCheckRun): Conditional<Subject> => ({
  applies: ({ source, probe }) => source.setup !== undefined && probe.team !== undefined,
  reason: "the tracker has no setup, which is optional (contract 1.14), or the probe names no team",
  run: ({ source, probe }) => run(present(source.setup, "the setup of the tracker"), present(probe.team, "the team named by the probe"), source),
});

/** Contract 1.14's setup (HEY-8): a state, a label and an epic it created are read back. */
const SETUP: Readonly<Record<string, Conditional<Subject>>> = {
  "setup.createState makes a state that setup.states reads back with its type": setupCheck(async (setup, team) => {
    const name = newName("state");
    await setup.createState(team, name, "unstarted");
    const states = await setup.states(team);
    expect(states.some((state) => state.name === name && state.type === "unstarted"), `states(${team}) must list ${name} as unstarted once it is created`);
  }),
  "setup.createLabel makes a label that setup.labels reads back": setupCheck(async (setup, team) => {
    const name = newName("label");
    await setup.createLabel(team, name);
    const labels = await setup.labels(team);
    expect(labels.includes(name),`labels(${team}) must list ${name} once it is created`);
  }),
  "setup.createEpic makes a ticket that read gives back by its key, with its title and no label": setupCheck(async (setup, team, source) => {
    const title = newName("epic");
    const { key } = await setup.createEpic(team, { title, description: "Made by the tracker contract suite." });
    const read = await source.read(key);
    expectTicket(read, `read(${key}) after createEpic`);
    expect((read as Ticket).title === title, `read(${key}) must give the epic's title`);
    expect(((read as Ticket).labels ?? []).length === 0, `${key} must carry no label, so the board never picks it`);
  }),
  "setup.findEpic gives the key of an open epic of the title, and null for a title the team has none of": setupCheck(async (setup, team) => {
    const title = newName("sought epic");
    expect((await setup.findEpic(team, title)) === null, `findEpic(${team}) must be null for a title no ticket has`);
    const { key } = await setup.createEpic(team, { title, description: "Made by the tracker contract suite." });
    const found = await setup.findEpic(team, title);
    expect(found?.key === key,`findEpic(${team}) must give ${key}, the epic just created with that title`);
  }),
};

/**
 * Runs every check against `source`, so one run reports EVERY way a tracker is wrong. `writing` is the plugin's manifest data (contract 1.1); the checks of it are skipped without. Every implementation's own test calls this, so "does Linear honour `read`" and "does the next tracker" are one question with one answer.
 * @param source the tracker under test
 * @param probe the state the caller seeded: the tickets and keys the checks use
 * @param writing the plugin's manifest data for filing a new ticket, when it declares any
 * @throws ContractError listing each failed check
 */
export function runTrackerConformance(source: TicketSource, probe: TrackerProbe, writing?: TrackerWriting): Promise<ConformanceResult> {
  return runChecks("tracker", { source, probe, writing }, {
    shape: ({ source: candidate }) => expect(hasFunctions(candidate, REQUIRED_OPERATIONS), `a tracker is an object with ${REQUIRED_OPERATIONS.join(", ")} functions`),
    always: ALWAYS,
    conditional: { ...CONDITIONAL, ...WRITING, ...FILING, ...UPKEEP, ...SETUP },
  });
}
