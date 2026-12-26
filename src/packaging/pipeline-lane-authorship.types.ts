import type { AuthorshipVerdict } from "../ownership/lane-ownership.types.ts";
import type { createFakeCodeHost } from "../plugins/fakes/code-host.ts";

/** A pull request the arm-pr authorship tests open as one author over the files it changes. */
export type ArmedControl = { author: string; files: string[] };

/** The fake code host a test answers from, held so that it can be replaced before each test. */
export type FakeHostHolder = { current: ReturnType<typeof createFakeCodeHost> };

/** A line the refusal must say: the pattern it matches, and the message shown when it does not. */
export type LoginSaying = { pattern: RegExp; message?: string };

/** One case of the login-reading tests: the login the code host answers with, or the reads that fail, and what the refusal must say. */
export type LoginReadingCase = { login?: string; failures?: string[]; says: LoginSaying[] };

/** Gives the login `pr open` authors as, the way the code host's rows answer it. */
export type LoginReader = () => string;

/** An authorship verdict that refuses or cannot ask: the one that carries the reason `why`. */
export type CannotSayVerdict = Extract<AuthorshipVerdict, { why: string }>;
