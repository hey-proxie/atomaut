// @ts-check
/** The checks of the manifest data a tracker declares for filing a new ticket (contract 1.1). */

import { createdKeyOf } from "../../../ticket-mode/run-filing/writer/created-tickets.ts";
import { PRIORITIES } from "../../contracts/tracker-records.ts";
import type { TrackerWriting } from "../../contracts/tracker-records.types.ts";
import { expect } from "../suite.ts";
import type { Conditional } from "../suite.types.ts";
import type { Subject } from "../tracker.types.ts";
import type { WritingCheck } from "./writer-declaration.types.ts";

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

export const WRITING: Readonly<Record<string, Conditional<Subject>>> = {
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
