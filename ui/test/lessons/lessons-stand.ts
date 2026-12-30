/**
 * The answer is the instance's own: the real route (`lessonsRoute`) answers over lessons files in a scratch state folder, so the list, an edit, a delete and every refusal are the backend's.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { lessonsRoute } from "../../../src/ticket-mode/retro/lessons-route.ts";
import { type Lesson, writeLessons } from "../../../src/ticket-mode/retro/lessons-store.ts";
import { standFetch } from "../fixtures.ts";
import { HERE } from "../fixtures/stand-defaults.ts";
import type { LessonsAnswerInputs, LessonsFetch, LessonsFetchOptions } from "./lessons-stand.types.ts";

export const CONFIRMED = Date.parse("2026-11-14T06:00:00Z");
export const CHANGESET = "A pull request that changes a published package carries a changeset.";

/** A lesson `id` of `text`, citing `runs`, confirmed at {@link CONFIRMED}. */
export const lessonOf = (id: string, text: string, runs: readonly string[] = ["A11-1@1000", "A11-2@2000", "A11-3@3000"]): Lesson => ({ id, text, runs, since: CONFIRMED, confirmedAt: CONFIRMED });

/** The lessons a scratch state folder holds by default: agent-org's changeset lesson and one of toolchain's. */
const DEFAULT_LESSONS: Readonly<Record<string, readonly Lesson[]>> = { "agent-org": [lessonOf("L1", CHANGESET)], toolchain: [lessonOf("T1", "Run the toolchain's own build before a release.", ["A11-7@7000", "A11-8@8000"])] };

/**
 * A scratch state folder holding `byRepository`'s lessons, by default the lessons above.
 * @param byRepository the lessons of each repository, by its name
 */
export function lessonsState(byRepository: Readonly<Record<string, readonly Lesson[]>> = DEFAULT_LESSONS): string {
  const stateDirectory = mkdtempSync(join(tmpdir(), "lessons-page-"));
  for (const [repository, lessons] of Object.entries(byRepository)) writeLessons(stateDirectory, repository, lessons);
  return stateDirectory;
}

/**
 * A `fetch` whose `/api/lessons` routes are the real route over `stateDirectory` with `tickets.lessons` `on`, or `fails`, and whose every other call is the shell's stand-in over `stand`. What the page changed is in the files the next brief reads (`briefLessons`).
 * @param stateDirectory the scratch state folder the real routes read and write
 * @param options the answers the fetch gives, all of them optional
 * @param options.on whether `tickets.lessons` is on
 * @param options.stand the instance stand the other calls are answered with
 * @param options.fails the failure the routes answer with, if any
 */
export function lessonsFetch(stateDirectory: string, { on = true, stand = { connections: [HERE] }, fails }: LessonsFetchOptions = {}): LessonsFetch {
  const shell = standFetch(stand);
  const serve = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const [, path] = /(\/api\/lessons(?:\/[a-z]+)?)$/.exec(url) ?? [];
    if (path === undefined) return shell(input, init);
    shell.paths.push(url);
    const [status, answer] = lessonsAnswer({ stateDir: stateDirectory, on, fails }, path, init);
    return Response.json(answer, { status, headers: { "Content-Type": "application/json" } });
  };
  return Object.assign(serve as LessonsFetch, { paths: shell.paths });
}

function lessonsAnswer({ stateDir, on, fails }: LessonsAnswerInputs, path: string, init: RequestInit | undefined): [number, unknown] {
  const method = init?.method ?? "GET";
  const body = typeof init?.body === "string" ? JSON.parse(init.body) as Record<string, unknown> : {};
  return fails === undefined ? lessonsRoute({ stateDir, on }, { method, path, body }) ?? [404, { error: `no route ${method} ${path}` }] : [fails.status, { error: fails.error }];
}
