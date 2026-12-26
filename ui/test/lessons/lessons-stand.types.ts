import type { Fetch } from "../../src/api/request.types.ts";
import type { Failure, Stand } from "../fixtures.types.ts";

/** The options of the lessons' fetch: whether the lessons are on, the stand under the other routes, and a failure the lessons route answers with. */
export type LessonsFetchOptions = Readonly<{ on?: boolean; stand?: Stand; fails?: Failure }>;

/** A `fetch` for the lessons page, which also records the paths it was asked. */
export type LessonsFetch = Fetch & Readonly<{ paths: string[] }>;

/** What the lessons route answers from: the scratch state folder, whether lessons are on, and a failure when one is set. */
export type LessonsAnswerInputs = Readonly<{ stateDir: string; on: boolean; fails?: Failure }>;
