import type { InstanceAnswers } from "../../../test/fixtures.types.ts";

/** The answer a stand gives to a post: the path posted to and the body it carries. */
export type PostFunction = (path: string, body: unknown) => unknown;

/** An instance a test builds and then changes: every answer of it can be set. */
export type MutableInstance = { -readonly [K in keyof InstanceAnswers]: InstanceAnswers[K] };
