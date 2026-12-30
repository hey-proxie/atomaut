import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import { standFetch } from "../../test/fixtures.ts";
import type { Stand } from "../../test/fixtures.types.ts";
import { HERE } from "../../test/fixtures/stand-defaults.ts";
import type { Fetch } from "../api/request.types.ts";
import { ShellFrame } from "../shell/ShellFrame.tsx";
import { ShellProvider } from "../shell/ShellProvider.tsx";
import { TicketsPage } from "../tickets/TicketsPage.tsx";
import { writerBoard } from "./new-ticket-fixtures.ts";
import type { WriterBoard } from "./new-ticket-fixtures.types.ts";
import type { PageWithOptions } from "./new-ticket-harness.types.ts";
import type { Run } from "./use-writer-runs.types.ts";
export { TICKETS } from "./new-ticket-fixtures.ts";

export const standOn = ({ instance }: WriterBoard): Stand => ({ connections: [HERE], instances: { here: instance } });

/**
 * The page over a board whose writer has `runs`.
 * @param runs the runs the board's writer lists
 * @param more the board's other answers, as `writerBoard` takes them
 * @param config the instance's config
 */
export const pageOver = async (runs: readonly Run[] = [], more: Parameters<typeof writerBoard>[1] = {}, config?: Parameters<typeof writerBoard>[2]) => {
  const board = writerBoard(runs, more, config);
  const page = await pageWith(standOn(board), { writes: config?.writer !== false });
  if (runs.length > 0 && config?.writer !== false) await screen.findAllByRole("region", { name: "New ticket request" });
  return { ...page, board };
};

/**
 * The Tickets page inside the shell, reading from `stand`; `wrap` stands between the page and its `fetch`, to hold or watch a call. Resolves once the tickets are drawn.
 * @param stand the instance the page reads from
 * @param options the page's options
 * @param options.wrap stands between the page and its `fetch`
 * @param options.writes whether the instance writes tickets, so its button and requests are waited for
 */
export async function pageWith(stand: Stand, { wrap = (base) => base, writes = true }: PageWithOptions = {}) {
  const base = standFetch(stand);
  const view = renderTicketsPage(wrap(base));
  await waitFor(() => expect(screen.queryByRole("status", { name: "Loading tickets" })).toBeNull());
  if (writes) await waitFor(() => expect(screen.getAllByRole("button", { name: "New ticket" }).every((button) => !(button as HTMLButtonElement).disabled)).toBe(true));
  if (writes) await waitFor(() => expect(base.paths.some((path) => path.endsWith("/api/writer"))).toBe(true));
  return { ...view, base };
}

function renderTicketsPage(fetchWith: Fetch) {
  return render(
    <ShellProvider fetchWith={fetchWith}>
      <ShellFrame page="tickets">
        <TicketsPage />
      </ShellFrame>
    </ShellProvider>,
  );
}

export const dialog = () => screen.getByRole("dialog", { name: "New ticket" });
export const inDialog = () => within(dialog());
export const openDialog = () => fireEvent.click(screen.getByRole("button", { name: "New ticket" }));
export const typeRequest = (text: string) => fireEvent.change(inDialog().getByLabelText("What is the ticket for?"), { target: { value: text } });
export const writeButton = () => inDialog().getByRole("button", { name: /^(Write ticket|Sending…)$/ }) as HTMLButtonElement;
export const strips = () => screen.queryAllByRole("region", { name: "New ticket request" });
export const textOf = (element: Element | null): string => element?.textContent ?? "";

/**
 * The bodies posted to `/api/writer` itself, not to a run's Stop or Dismiss.
 * @param base the stand's fetch, with the requests it has made
 */
export const sent = (base: ReturnType<typeof standFetch>) => base.requests.filter(({ method, path }) => method === "POST" && path === "/c/here/api/writer").map(({ body }) => body);
