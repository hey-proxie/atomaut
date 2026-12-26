/**
 * The types of `trace-github-named.test.ts`: the pages a fake GitHub serves, and the options of the named reader.
 */
import type { TraceEvent } from "../store.ts";
import type { githubEventsOfNamed } from "../trace.ts";

/** The options of the fake `gh` that serves named subjects: the timelines it has, and the paths it refuses. */
export type NamedGhOptions = { timelines?: Record<string, unknown[]>; broken?: string[]; };

/** The inputs of reading the named subjects: the held events, the reader, and the start of the window. */
export type NamedReadOptions = { held: TraceEvent[]; gh: Parameters<typeof githubEventsOfNamed>[0]["gh"]; since?: number; };

/** A served reply: its etag and its body. */
export type PageReply = { etag: string; body: unknown; };

/** The pages a fake GitHub serves, by path. */
export type FakePages = Record<string, PageReply | undefined>;
