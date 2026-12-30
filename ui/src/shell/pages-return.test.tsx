import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import { GRILL } from "../../../src/ticket-mode/queue-view/board-view.ts";
import { standFetch, ticket } from "../../test/fixtures.ts";
import type { Stand } from "../../test/fixtures.types.ts";
import { HERE } from "../../test/fixtures/stand-defaults.ts";
import { answerOf, PLUGIN_FILES, pluginsFetch, pluginsSettings, standOf as pluginsOf } from "../../test/plugins/plugins-stand.ts";
import { detailStand } from "../../test/run-detail/run-detail-stand.ts";
import { boardRuns, runsStand, working } from "../../test/runs/runs-stand.ts";
import { modelsConfig, settingsFetch, standOf as settingsOf } from "../../test/settings/settings-stand.ts";
import type { Fetch } from "../api/request.types.ts";
import { writerRun } from "../new-ticket/new-ticket-fixtures.ts";
import { PluginsApp } from "../plugins/PluginsApp.tsx";
import { RunsApp } from "../runs/RunsApp.tsx";
import { SettingsApp } from "../settings/SettingsApp.tsx";
import { answers, BACKLOG, standOf as ticketsStand } from "../tickets/tickets-harness.tsx";
import { TicketsPage } from "../tickets/TicketsPage.tsx";
import type { ReturnOptions, ReturnPage, WriterControl } from "./pages-return.types.ts";
import { ShellFrame } from "./ShellFrame.tsx";
import { ShellProvider } from "./ShellProvider.tsx";

beforeEach(() => {
  localStorage.clear();
});

const here = (): Stand => ({ connections: [HERE], instances: { here: { config: modelsConfig() } } });

/** A host whose publisher, slack, can be disabled from the page. */
const WITH_SLACK = { tickets: { providers: { tracker: { provider: "linear", enabled: true }, codeHost: { provider: "github", enabled: true }, exposure: { provider: "tailscale", enabled: true }, publish: { provider: "slack", enabled: true } } } };

const settingsPage = (section: "machine" | "models" | "workers"): ReturnPage => ({
  path: `/settings/${section}`, serve: () => settingsFetch(here(), settingsOf()), draw: (fetchWith) => render(<SettingsApp section={section} fetchWith={fetchWith} />),
  drawn: () => screen.findByText(/^Host file/),
});

/** Each page at its address: the stand-in it reads, how it is drawn, and what it draws once its data is in. */
const PAGES: Readonly<Record<string, ReturnPage>> = {
  Tickets: {
    path: "/tickets", serve: () => standFetch(ticketsStand(answers())),
    draw: (fetchWith) => render(<ShellProvider fetchWith={fetchWith}><ShellFrame page="tickets"><TicketsPage /></ShellFrame></ShellProvider>),
    drawn: () => screen.findByRole("region", { name: "Backlog" }),
  },
  Runs: { path: "/runs", serve: () => standFetch(runsStand()), draw: (fetchWith) => render(<RunsApp fetchWith={fetchWith} />), drawn: () => waitFor(() => expect(document.getElementById("run-A11-184")).not.toBeNull()) },
  "Run detail": { path: "/runs/A11-183", serve: () => standFetch(detailStand("running")), draw: (fetchWith) => render(<RunsApp fetchWith={fetchWith} />), drawn: () => screen.findByRole("heading", { level: 1 }) },
  Machine: settingsPage("machine"),
  Models: settingsPage("models"),
  Workers: settingsPage("workers"),
  Plugins: { path: "/settings/plugins", serve: () => pluginsFetch(here(), pluginsOf({ answer: () => answerOf({ host: WITH_SLACK }) }), pluginsSettings()), draw: (fetchWith) => render(<PluginsApp fetchWith={fetchWith} />), drawn: () => screen.findByRole("tabpanel") },
};

/**
 * `heldReturnTo`, resolving to the release of the held reads.
 * @param page the page to draw again
 */
const returnTo = async (page: ReturnPage) => {
  const reads = await heldReturnTo(page);
  return reads.release;
};

/**
 * Draw `page` once with its reads answered, leave it, and draw it again at `path` (its own by default) with every read held, answered from `again` (the page's stand-in by default), as a
 * click back to it does: resolves to the held reads.
 * @param page the page to draw
 * @param options the address and the stand-in to draw it again with
 * @param options.path the address to draw it at, its own by default
 * @param options.again the stand-in the page reads from when it is drawn again, its own by default
 */
async function heldReturnTo(page: ReturnPage, { path = page.path, again = page.serve }: ReturnOptions = {}) {
  history.replaceState(null, "", page.path);
  page.draw(page.serve());
  await page.drawn();
  cleanup();
  history.replaceState(null, "", path);
  const reads = held(again());
  page.draw(reads.fetchWith);
  await act(async () => undefined);
  return reads;
}

/**
 * A `fetch` that holds every call, `/api/connections` too, until `release`, then answers it from `inner`: a page whose reads are all still in flight. `paths` are the calls made, as they are made.
 * @param inner the fetch that answers each call once it is released
 */
function held(inner: Fetch) {
  const paths: string[] = [];
  const { promise: gate, resolve: open }: PromiseWithResolvers<void> = Promise.withResolvers();
  const fetchWith: Fetch = async (input, init) => {
    paths.push(String(input));
    await gate;
    return inner(input, init);
  };
  return { fetchWith, paths, release: () => act(async () => { open(); await gate; await new Promise((done) => setTimeout(done, 50)); }) };
}

/** A run that has started since the kept queue was read. */
const startedSince = () => standFetch(runsStand({ runs: [...boardRuns(), working({ key: "A11-999", title: "Started since", startedAgo: 1000 })] }));

/** Plugins whose settings read keeps failing. */
const failingSettings = () => pluginsFetch(here(), pluginsOf({ answer: () => answerOf({ host: WITH_SLACK }) }), pluginsSettings({ files: PLUGIN_FILES, viewFails: { status: 500, error: "the settings cannot be read" } }));

/** A ticket that needs a decision, which the Grill control is drawn for. */
const DECISION_TICKET = ticket({ key: "A11-6", title: "Needs a decision", needsDecision: { kind: "open", reason: "Two readings" } } as never);

/** A ticket request the writer has under way, which its Stop is drawn for. */
const WRITER_RUN = writerRun();

const asked = (paths: readonly string[], path: string): number => paths.filter((called) => called.endsWith(path)).length;

const skeleton = (): Element | null => document.querySelector('[aria-busy="true"]');
const isEnabled = (element: Element | null): boolean => element instanceof HTMLElement && !(element as HTMLButtonElement).disabled;

describe("a page the tab has drawn before", () => {
  it.each(Object.keys(PAGES))("%s draws its last data at once, with no skeleton, while its reads are in flight", async (name) => {
    await returnTo(PAGES[name]);
    expect(skeleton()).toBeNull();
    await PAGES[name].drawn();
  });

  it.each(Object.keys(PAGES))("%s draws nothing kept on the first visit of a tab: the skeleton while it reads", async (name) => {
    history.replaceState(null, "", PAGES[name].path);
    PAGES[name].draw(held(PAGES[name].serve()).fetchWith);
    await act(async () => undefined);
    expect(skeleton()).not.toBeNull();
  });

  it("refreshes in place: the instance's answer replaces the kept one without a skeleton between", async () => {
    history.replaceState(null, "", "/runs");
    const first = runsStand();
    render(<RunsApp fetchWith={standFetch(first)} />);
    await PAGES.Runs.drawn();
    cleanup();
    const later = held(standFetch({ ...first, instances: { here: { ...first.instances?.here, queue: { ...first.instances?.here?.queue, entries: [] } as never } } }));
    render(<RunsApp fetchWith={later.fetchWith} />);
    await act(async () => undefined);
    expect(document.getElementById("run-A11-184")).not.toBeNull();
    await later.release();
    expect(document.getElementById("run-A11-184")).toBeNull();
    expect(screen.getByText("No runs yet")).toBeTruthy();
    expect(skeleton()).toBeNull();
  });
});

/**
   * The controls that write on each page, found once `open` has opened what the page draws closed.
   * A kept page draws some of these controls a tick after the rest, so each is waited for, not read once.
   * A ticket request comes from a read of its own (`/api/writer`), so its first visit ends only once its Stop is drawn: a page left before that answer has no request kept to draw.
 */
const WRITERS: Readonly<Record<string, WriterControl>> = {
  "Runs: the pool's Pause": { page: PAGES.Runs, controls: () => [...document.querySelectorAll(".pool-bar button")] },
  "Run detail: the run's verbs": { page: PAGES["Run detail"], controls: () => [...document.querySelectorAll(".run-buttons button")] },
  "Machine: Restore": { page: PAGES.Machine, controls: () => [screen.getByRole("button", { name: "Restore the backup of host.json" })] },
  "Models: the selects": { page: PAGES.Models, controls: () => [document.getElementById("new-runs-model"), document.getElementById("new-runs-effort")] },
  "Workers: Pause and the number of workers": { page: PAGES.Workers, controls: () => [document.getElementById("workers-at-once"), screen.getByRole("button", { name: "Pause" })] },
  "Tickets: Grill": {
    page: { ...PAGES.Tickets, serve: () => standFetch(ticketsStand(answers({ tickets: [...BACKLOG, DECISION_TICKET] }))) },
    open: () => fireEvent.click(screen.getByRole("button", { name: "Expand Backlog" })), controls: () => screen.getAllByRole("button", { name: GRILL }) },
  "Tickets: a ticket request's Stop": {
    page: { ...PAGES.Tickets, serve: () => standFetch(ticketsStand(answers({ writer: { runs: [WRITER_RUN] } }))),
      drawn: () => waitFor(() => expect(document.querySelector(".run-stop")).not.toBeNull()),
    },
    controls: () => [...document.querySelectorAll(".run-stop")],
  },
  "Plugins: a plugin's action": {
    page: PAGES.Plugins, open: () => fireEvent.click(within(screen.getByRole("region", { name: "Publisher" })).getAllByRole("button")[0]),
    controls: () => [screen.getByRole("button", { name: "Disable slack" })],
  },
};

describe("the controls that write, on a page drawn from what the tab kept", () => {
  it.each(Object.keys(WRITERS))("%s waits for the instance's own answer", async (name) => {
    const { page, controls, open } = WRITERS[name];
    const release = await returnTo(page);
    open?.();
    await waitFor(() => expect(controls().length).toBeGreaterThan(0));
    expect(controls()).not.toContain(null);
    expect(controls().some(isEnabled)).toBe(false);
    await release();
    expect(controls().every(isEnabled)).toBe(true);
  });
});

describe("a page drawn from what the tab kept, where only the instance's answer will do", () => {
  it("Tickets asks for the parents only once the instance has listed the tickets again, since it works them out from that list", async () => {
    const reads = await heldReturnTo(PAGES.Tickets);
    expect(asked(reads.paths, "/api/parents")).toBe(0);
    await reads.release();
    await waitFor(() => expect(asked(reads.paths, "/api/parents")).toBe(1));
  });

  it("Plugins reads the plugins once, though the fresh connections list follows the kept one", async () => {
    const reads = await heldReturnTo(PAGES.Plugins);
    await reads.release();
    expect(asked(reads.paths, "/api/plugins")).toBe(1);
  });

  it("a run's page is its skeleton, not \"no longer on the board\", when the kept queue does not hold a run that has started since", async () => {
    const reads = await heldReturnTo(PAGES.Runs, { path: "/runs/A11-999", again: startedSince });
    expect(screen.queryByText("This run is no longer on the board")).toBeNull();
    expect(screen.getByRole("status", { name: "Loading run" })).toBeTruthy();
    await reads.release();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Started since");
  });

  it("Plugins: a plugin's action does not wait on a settings read that keeps failing", async () => {
    const reads = await heldReturnTo(PAGES.Plugins, { again: failingSettings });
    await reads.release();
    fireEvent.click(within(screen.getByRole("region", { name: "Publisher" })).getAllByRole("button")[0]);
    expect(isEnabled(screen.getByRole("button", { name: "Disable slack" }))).toBe(true);
  });
});
