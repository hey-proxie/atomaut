import { render, screen, waitFor, within } from "@testing-library/react";

import { standFetch } from "../../test/fixtures.ts";
import { runsStand } from "../../test/runs/runs-stand.ts";
import type { PageOnOptions } from "./runs-harness.types.ts";
import { RunsApp } from "./RunsApp.tsx";

export { fireEvent, screen, waitFor, within } from "@testing-library/react";

beforeEach(() => {
  localStorage.clear();
  history.replaceState(null, "", "/runs");
});

/**
 * The Runs page in the shell, reading from a stand-in instance; resolves once the list, the empty panel or the failure has been drawn.
 * @param options the stand-in instance the page reads from, and what to wait for.
 * @param options.stand the stand-in instance the page reads from, the Runs stand by default.
 * @param options.ready whether to wait until the page has drawn, rather than return at once.
 */
export async function pageOn({ stand = runsStand(), ready = true }: PageOnOptions = {}) {
  const fetchWith = standFetch(stand);
  const view = render(<RunsApp fetchWith={fetchWith} />);
  if (ready) await waitFor(() => expect(screen.queryByRole("status", { name: "Loading runs" })).toBeNull());
  return { ...view, fetchWith };
}

export const textOf = (element: Element | null): string => element?.textContent ?? "";
/**
 * The row of a run.
 * @param key the run's key, such as A11-183.
 */
export const rowOf = (key: string): HTMLElement => {
  const row = document.getElementById(`run-${key}`);
  if (row === null) throw new Error(`no row for ${key}`);
  return row;
};
export const keysShown = (): string[] => [...document.querySelectorAll<HTMLElement>(".run-row")].map((row) => row.id.replace(/^run-/, ""));
/** The headings of the groups drawn, with the count each shows. */
export const headings = (): string[] => [...document.querySelectorAll<HTMLElement>(".runs-head")].map((head) => textOf(head).replace(/(\D)(\d+)$/, "$1 $2"));
export const rail = () => within(screen.getByRole("navigation", { name: "Run status" }));
/**
 * The names of the buttons of a row, in the order they are drawn.
 * @param key the run's key, such as A11-183.
 */
export const buttonsOf = (key: string): string[] => within(rowOf(key)).queryAllByRole("button").map((button) => button.getAttribute("aria-label") ?? "");
export const posts = (fetchWith: ReturnType<typeof standFetch>, path: string) => fetchWith.requests.filter((request) => request.method === "POST" && request.path.endsWith(path));
