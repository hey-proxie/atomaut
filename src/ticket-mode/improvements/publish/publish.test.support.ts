/** Test support for `improve publish`: a code host that stands in, a qualified proposal made with no program, and one made with real git and a bare `origin`. */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { fixtureGit } from "../../../lib/git/git-fixture.ts";
import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { CRITERION_PASS, repository } from "../candidate.test.support.ts";
import { makeCandidate } from "../candidate.ts";
import { improvementsDirectory } from "../folders.ts";
import { askFor, NOW, repeatedFailure, standIn } from "../propose.test.support.ts";
import { propose } from "../propose.ts";
import type { Candidates, ProposeDependencies } from "../propose.types.ts";
import type { Board } from "../sources.types.ts";
import type { Check, Checkout, FakeHost, HeldPulls, PublishWorld, Rewrite, StandInWorld } from "./publish.test.support.types.ts";
import type { DraftTree, PublishDependencies } from "./publish.types.ts";

export const ON = { enabled: true, draftPulls: true, perWeek: 5, maxUsd: 100 } as const;

const MADE = { clone: "/clone", base: "b", candidate: "c", path: "src/ticket-mode/worker-files/work-brief.ts", passage: "Check each one.", diff: "the diff\n" };
/** Candidates that answer `made` and make nothing. */
const candidatesOf = (made: typeof MADE): Candidates => ({ make: () => made, open: () => ({ clone: "/clone", base: "b", brief: "" }), insert: () => made, writesAnotherBrief: () => Promise.resolve(true) });

/** A qualified proposal that adds `passage`, and what publishes it with its git and code host standing in: no program is started. */
export async function standInWorld(passage = MADE.passage): Promise<StandInWorld> {
  const { board } = repeatedFailure(60);
  const id = await qualifiedId({ board, now: () => NOW, toolRoot: "/tool", evaluator: standIn().evaluator, candidates: candidatesOf({ ...MADE, passage }), settings: () => ON }, "example.patch");
  const host = fakeHost();
  const done: string[] = [];
  const tree = standInTree(done, { ...MADE, passage });
  const dependencies: PublishDependencies = { board, now: () => NOW, toolRoot: "/tool", environment: {}, codeHost: host.codeHost, accept: () => 0, settings: () => ON, tree };
  return { board, id, host, done, tree, dependencies };
}

/** The id of the qualified proposal a live attempt at `patch` with `dependencies` leaves. */
async function qualifiedId(dependencies: ProposeDependencies, patch: string): Promise<string> {
  const answer = await propose(askFor({ patch }), dependencies);
  assert.match(answer, /^qualified: better\n/);
  return answer.split("/").at(-1) as string;
}

/** A code host that keeps every `gh` call, and from a `pr create` on answers its branch's pull request as open. */
export function fakeHost(): FakeHost {
  const calls: string[][] = [];
  const pulls: HeldPulls = new Map();
  const gh = (words: string[]): void => {
    calls.push(words);
    if (words[1] === "create") pulls.set(words[words.indexOf("--head") + 1], [{ number: calls.length, state: "OPEN" }]);
  };
  return { calls, pulls, codeHost: { repositoryOf: () => "o/atomaut", pullsOf: (_repository, branch) => pulls.get(branch) ?? [], gh } };
}

/** Git that answers `made` as the candidate, and does nothing but note in `done` what was committed and pushed. */
const standInTree = (done: string[], made: typeof MADE): DraftTree => ({
  remake: () => made, originOf: () => ({ url: "/origin", branch: "main" }), refuseStale: () => {}, branchesOf: () => [],
  commit: () => {
    done.push("commit");
    return Promise.resolve();
  },
  push: () => { done.push("push"); },
});

/** A proposal qualified on real git, with the evaluator and the two briefs standing in, and what publishes it to a fake code host. */
export async function publishWorld(): Promise<PublishWorld> {
  const { root, board } = repeatedFailure();
  const { source, origin } = checkoutWithOrigin();
  const patch = join(root, "the.patch");
  writeFileSync(patch, CRITERION_PASS);
  const candidates: Candidates = { ...candidatesOf(MADE), make: makeCandidate };
  const id = await qualifiedId({ board, now: () => NOW, toolRoot: source, evaluator: standIn().evaluator, candidates, settings: () => ON }, patch);
  const host = fakeHost();
  const dependencies: PublishDependencies = { board, now: Date.now, toolRoot: source, environment: {}, codeHost: host.codeHost, accept: () => 0, settings: () => ON };
  return { board, id, source, origin, host, dependencies };
}

/** A checkout whose bare `origin` holds its `main`, with an author of its own. */
export function checkoutWithOrigin(): Checkout {
  const { source } = repository();
  const origin = join(temporaryDirectory("improve-origin-"), "atomaut.git");
  fixtureGit(source, "init", "--quiet", "--bare", "--initial-branch=main", origin);
  fixtureGit(source, "remote", "add", "origin", origin);
  fixtureGit(source, "push", "--quiet", "origin", "main");
  fixtureGit(source, "config", "user.name", "A Person");
  fixtureGit(source, "config", "user.email", "person@example.invalid");
  return { source, origin };
}

export const folderOf = (board: Board, id: string): string => join(improvementsDirectory(board.stateDir), id);

/** Runs `check` with the file `name` of the proposal `id` on `board` rewritten by `change`, and puts it back. */
export async function withChanged({ board, id }: Pick<StandInWorld, "board" | "id">, { name, change }: Rewrite, check: Check): Promise<void> {
  const path = join(folderOf(board, id), name);
  const text = readFileSync(path, "utf8");
  writeFileSync(path, change(text));
  await check();
  writeFileSync(path, text);
}
