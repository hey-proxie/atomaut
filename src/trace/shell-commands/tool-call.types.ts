/**
 * The types of `tool-call.test.ts`: one message block of a transcript fixture.
 */

/** One content block of an assistant message in the fixture: its id, its content, and whether it is a subagent's. */
export type Block = { id: string; content: object; side?: boolean };
