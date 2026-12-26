import { forgetProcessSnapshot, withBoardSnapshot } from "../../board/board-snapshot.ts";
import { substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow, type FakeRow, type FakeRowsWorld } from "../../plugins/fakes/code-host-rows.ts";
import { watchedRows } from "../../plugins/fakes/watched-rows.test.support.ts";
import type { BoardRowFacts } from "./board-snapshot-fixture.types.ts";

/**
 * A row that is ready and open but is NOT an item of the project.
 * @param world the fake rows world to seed
 * @param number the issue number of the row
 */
export function readyOffBoard(world: FakeRowsWorld, number: number) {
  world.rows.set(number, fakeRow(world, number, { labels: ["ready"] }));
}

/**
 * A process that failed as `gh` does: its message, its exit status, and the response body it printed before exiting on `.stdout`.
 * @param message the error message the process reports
 * @param stdout the response body it printed before exiting, when it printed one
 */
export const failedProcess = (message: string, stdout?: string) => Object.assign(new Error(message), { status: 1, ...(stdout === undefined ? {} : { stdout }) });

/**
 * A board of `pages` pages of items (a page holds 100), every item at Ready.
 * @param world the fake rows world to seed
 * @param pages the number of pages to fill
 */
export function boardOfPages(world: FakeRowsWorld, pages: number) {
  for (let number = 1; number <= (pages - 1) * 100 + 1; number += 1) onBoard(world, number, { status: "Ready" });
}

/**
 * A row on the board at `status` (left out: boarded with no Status), open unless it says otherwise; `ready` also labels it so.
 * @param world the fake rows world to seed
 * @param number the issue number of the row
 * @param given the row's own fields, including its `status` and `ready`
 * @param given.status the row's Status on the board, left out for none
 * @param given.ready whether the row also carries the `ready` label
 */
export function onBoard(world: FakeRowsWorld, number: number, { status, ready = false, ...over }: BoardRowFacts & Partial<FakeRow> = {}) {
  world.rows.set(number, fakeRow(world, number, { onBoard: true, boardStatus: status ?? null, labels: ready ? ["ready"] : [], ...over }));
}

/** The fake code host in place, its operations WATCHED, and its world. A case seeds the world and counts what the snapshot asked of the rows (`asked("boardItemsPageOf")`). */
export function board() {
  const host = createFakeCodeHost();
  const watched = watchedRows(host);
  substituteCodeHost(watched.host);
  const asked = (op: string) => watched.calls.filter((call) => call.op === op);
  return { world: host.rowsWorld, calls: watched.calls, asked };
}

/**
 * `exists` is stubbed true because `writeFile` drops the file: with the real `existsSync`, a snapshot never written would read as deleted and every reuse would sweep again.
 */
export const quiet = { fetchReady: () => [], mkdir: () => {}, writeFile: () => {}, log: () => {},
  exists: () => true };

/**
 * Forgets the process's record, then runs one board mutation through `withBoardSnapshot`: the sweep it pays is what a test counts.
 * @param io the injected operations the snapshot uses, defaulting to `quiet`
 */
export function sweepOnce(io: Partial<typeof quiet>) {
  forgetProcessSnapshot();
  withBoardSnapshot(() => {}, { ...io });
}

/**
 * A filesystem of directories and files (path to text), in the shapes git writes, for `commonGitDirectoryOf` and the refusal.
 * @param given the directories and files the fake holds
 * @param given.dirs the directory paths that exist
 * @param given.files the text of each file, by its path
 */
export function fakeGitFs({ dirs: directories = [] as string[], files = {} as Record<string, string> }) {
  return {
    exists: (path: string) => directories.includes(path) || Object.hasOwn(files, path),
    isDirectory: (path: string) => directories.includes(path),
    read: (path: string) => { if (!Object.hasOwn(files, path)) throw new Error(`ENOENT ${path}`); return files[path]; },
  };
}

/** The primary at /repo, and two linked worktrees made by `git worktree add`. */
export const REPO_WITH_WORKTREES = fakeGitFs({
  dirs: ["/repo/.git"],
  files: {
    "/wts/wt-a/.git": "gitdir: /repo/.git/worktrees/wt-a\n", "/repo/.git/worktrees/wt-a/commondir": "../..\n",
    "/wts/wt-b/.git": "gitdir: /repo/.git/worktrees/wt-b\n", "/repo/.git/worktrees/wt-b/commondir": "../..\n",
  },
});
