import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { standFetch } from "../../test/fixtures.ts";
import type { InstanceAnswers } from "../../test/fixtures.types.ts";
import type { Fetch } from "../api/request.types.ts";
import { FILED, writerBoard, writerRun } from "../new-ticket/new-ticket-fixtures.ts";
import type { WriterBoard } from "../new-ticket/new-ticket-fixtures.types.ts";
import { standOn } from "../new-ticket/new-ticket-harness.tsx";
import type { Run } from "../new-ticket/use-writer-runs.types.ts";
import type { Page } from "../shell/routes.types.ts";
import { ShellFrame } from "../shell/ShellFrame.tsx";
import { ShellProvider } from "../shell/ShellProvider.tsx";
import type { DismissFinishedBody, FinishedFields, PageInOptions, PanelOverOptions } from "./notifications-harness.types.ts";
import type { RunsAction } from "../new-ticket/use-writer-runs.types.ts";
export { FILED } from "../new-ticket/new-ticket-fixtures.ts";
export { REQUEST } from "../new-ticket/new-ticket-fixtures.ts";

const MINUTE_MS = 60_000;

/**
 * A request that finished `minutes` ago.
 * @param fields the run's fields; `minutes` is how long ago it finished, 2 by default
 */
export const finished = (fields: FinishedFields = {}): Run => {
  const { minutes = 2, ...rest } = fields;
  return writerRun({ phase: "finished", status: "done", finishedAt: Date.now() - minutes * MINUTE_MS, tickets: [FILED], ...rest });
};

export const failedRun = (fields: FinishedFields = {}): Run => finished({ status: "failed", failure: "The brief names no team", tickets: [], ...fields });

/**
 * `post` for a board that keeps its runs: a dismiss removes that run, Clear all removes every finished one, and the answer is the runs left.
 * @param view the board whose runs the answers list
 */
export const keeping = (view: WriterBoard["view"]): InstanceAnswers["post"] => (path, body) => {
  const one = /\/api\/writer\/([^/]+)\/dismiss$/.exec(path);
  if (one !== null) view.show(view.runs.filter((run) => run.id !== one[1]));
  if (path === "/api/writer/dismiss-finished") view.show(view.runs.filter((run) => run.phase !== "finished" || !(body as DismissFinishedBody).ids.includes(run.id)));
  return { runs: view.runs };
};

/**
 * The page with its panel open, once the bell counts the finished requests the board lists.
 * @param runs the runs the board lists
 * @param options the page to open, the board's other answers and the instance's config
 * @param options.more the board's other answers, as `writerBoard` takes them
 * @param options.page the shell page to open
 * @param options.wrap stands between the page and its `fetch`, to hold or watch a call
 * @param options.config the instance's config
 */
export async function panelOver(runs: readonly Run[], { more, page = "tickets", wrap, config }: PanelOverOptions = {}) {
  const opened = await pageIn(page, runs, { more, wrap, config });
  const count = runs.filter((run) => run.phase === "finished").length;
  await waitFor(() => expect(screen.getByRole("button", { name: `Notifications, ${count}` })).toBeTruthy());
  fireEvent.click(screen.getByRole("button", { name: `Notifications, ${count}` }));
  return opened;
}

/**
 * A page of the shell, with a ticket search to hold the focus, over a board whose writer lists `runs`.
 * @param page the shell page to open
 * @param runs the runs the board lists
 * @param options the board's other answers, the wrap of the page's `fetch` and the instance's config
 * @param options.more the board's other answers; by default a dismiss removes the run it names
 * @param options.wrap stands between the page and its `fetch`, to hold or watch a call
 * @param options.config the instance's config
 */
export async function pageIn(page: Page, runs: readonly Run[], { more = (view) => ({ post: keeping(view) }), wrap = (fetchWith) => fetchWith, config }: PageInOptions = {}) {
  const board = writerBoard(runs, more, config);
  const base = standFetch(standOn(board));
  const view = renderShellPage(page, wrap(base));
  await waitFor(() => expect(base.paths.some((path) => path.endsWith("/api/writer"))).toBe(true));
  await waitFor(() => expect(screen.getByRole("button", { name: /^Notifications, \d+$/ })).toBeTruthy());
  return { ...view, base, board };
}

function renderShellPage(page: Page, fetchWith: Fetch) {
  return render(
    <ShellProvider fetchWith={fetchWith}>
      <ShellFrame page={page}>
        <input aria-label="Search tickets" />
      </ShellFrame>
    </ShellProvider>,
  );
}

export const bell = () => screen.getByRole("button", { name: /^Notifications, \d+$/ });
export const panel = () => screen.getByRole("dialog", { name: "Notifications" });
export const inPanel = () => within(panel());
export const openPanel = () => fireEvent.click(bell());
export const items = () => within(panel()).queryAllByRole("listitem").filter((item) => item.classList.contains("notification"));
export const textOf = (element: Element | null | undefined): string => element?.textContent ?? "";

/**
 * Reads the requests again, as the poll does every 5 s, once the board's runs have changed.
 * @param until the check that holds once the page shows the change
 */
export async function readAgain(until: RunsAction): Promise<void> {
  await act(async () => { globalThis.dispatchEvent(new Event("focus")); });
  await waitFor(until);
}
