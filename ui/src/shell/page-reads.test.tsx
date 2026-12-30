import { act, render } from "@testing-library/react";

import { compareCodeUnits } from "../../../src/lib/code-unit-order.ts";
import { roundsOf } from "../../../src/ticket-mode/page-reads/page-reads.ts";
import { PAGE_NAMES, type PageName } from "../../../src/ticket-mode/page-reports/page-reports.ts";
import { PERSONAL, standFetch } from "../../test/fixtures.ts";
import type { InstanceAnswers, Stand } from "../../test/fixtures.types.ts";
import { queueOf } from "../../test/fixtures/stand-defaults.ts";
import { lessonsFetch, lessonsState } from "../../test/lessons/lessons-stand.ts";
import { outcomesFetch, outcomesFiles } from "../../test/outcomes/outcomes-stand.ts";
import { pluginsFetch, pluginsSettings, standOf as pluginsOf } from "../../test/plugins/plugins-stand.ts";
import { runsStand } from "../../test/runs/runs-stand.ts";
import { modelsConfig, settingsFetch, standOf as settingsOf } from "../../test/settings/settings-stand.ts";
import type { Fetch } from "../api/request.types.ts";
import { LessonsApp } from "../lessons/LessonsApp.tsx";
import { OutcomesApp } from "../outcomes/OutcomesApp.tsx";
import { PluginsApp } from "../plugins/PluginsApp.tsx";
import { RunsApp } from "../runs/RunsApp.tsx";
import { SettingsApp } from "../settings/SettingsApp.tsx";
import { BACKLOG } from "../tickets/tickets-harness.tsx";
import { App } from "./App.tsx";
import type { HeldRequest, OpenedPage, PageOpener } from "./page-reads.types.ts";

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

const queue = runsStand().instances?.personal?.queue ?? queueOf("running");
const RUN_KEY = queue.entries[0].ticket.key;

/** An instance reached over SSH that writes tickets, reads scopes on demand and offers the tracker's projects. */
const stand: Stand = {
  connections: [PERSONAL],
  instances: { personal: { config: modelsConfig({ writer: true, scopes: true, projects: true }), tickets: BACKLOG, queue, writer: { runs: [] }, projects: [], people: { people: [], unassigned: 0, total: 0 } } satisfies InstanceAnswers },
};

const settings = (section: "models" | "workers" | "machine"): OpenedPage =>
  ({ path: `/settings/${section}`, fetch: settingsFetch(stand, settingsOf()), draw: (fetchWith) => <SettingsApp section={section} fetchWith={fetchWith} /> });

const runs = (path: string): OpenedPage => ({ path, fetch: standFetch(stand), draw: (fetchWith) => <RunsApp fetchWith={fetchWith} /> });

/** Each page at its address, with what answers its reads and how it is drawn. */
const PAGES: Readonly<Record<PageName, PageOpener>> = {
  Tickets: () => ({ path: "/tickets", fetch: standFetch(stand), draw: (fetchWith) => <App fetchWith={fetchWith} /> }),
  Runs: () => runs("/runs"),
  "Run detail": () => runs(`/runs/${RUN_KEY}`),
  Outcomes: () => ({ path: "/outcomes", fetch: outcomesFetch(outcomesFiles(), { stand }), draw: (fetchWith) => <OutcomesApp fetchWith={fetchWith} /> }),
  Lessons: () => ({ path: "/lessons", fetch: lessonsFetch(lessonsState(), { stand }), draw: (fetchWith) => <LessonsApp fetchWith={fetchWith} /> }),
  "Settings, Models": () => settings("models"),
  "Settings, Workers": () => settings("workers"),
  "Settings, Machine": () => settings("machine"),
  Plugins: () => ({ path: "/settings/plugins", fetch: pluginsFetch(stand, pluginsOf(), pluginsSettings()), draw: (fetchWith) => <PluginsApp fetchWith={fetchWith} /> }),
};

/** The health line's read, which no draw waits for: it is released with its round and not named in it, so a read made to wait for it moves to a later round. */
const HEALTH = "/api/health";

/**
 * A `fetch` that leaves every request unanswered until it is released.
 * @param answer what answers a released request
 */
function holding(answer: Fetch) {
  const waiting: HeldRequest[] = [];
  const fetchWith: Fetch = (input, init) => {
    const path = String(input).replace(/^\/c\/[^/]+/, "");
    return new Promise((done, fail) => { waiting.push({ path, release: () => void answer(input, init).then(done, fail) }); });
  };
  return { fetchWith, waiting };
}

const isBusy = (): boolean => document.querySelector('[aria-busy="true"]') !== null;

/** A page that draws nothing after this many rounds is not going to. */
const MOST_ROUNDS = 6;

/**
 * The rounds a page sends until it is drawn: the reads waiting when it goes quiet are one round, released together.
 * @param waiting the requests the page has sent and had no answer to
 */
async function roundsUntilDrawn(waiting: HeldRequest[]): Promise<string[][]> {
  const rounds: string[][] = [];
  await untilQuiet(waiting);
  while (isBusy() && waiting.length > 0 && rounds.length < MOST_ROUNDS) rounds.push(await releasedRound(waiting));
  return rounds;
}

/**
 * Answers the reads waiting, and waits for the page to go quiet again.
 * @param waiting the requests the page has sent and had no answer to
 */
async function releasedRound(waiting: HeldRequest[]): Promise<string[]> {
  const round = waiting.splice(0);
  for (const read of round) read.release();
  await untilQuiet(waiting);
  return round.map(({ path }) => path).filter((path) => path !== HEALTH).toSorted(compareCodeUnits);
}

/** How many turns of the event loop in a row must send nothing for the page to be quiet: counted in turns, not in time, so a busy machine cannot cut a round short. */
const QUIET_TURNS = 20;

async function untilQuiet(waiting: readonly HeldRequest[]): Promise<void> {
  let sent: number;
  for (let quiet = 0; quiet < QUIET_TURNS; quiet = waiting.length === sent ? quiet + 1 : 0) {
    sent = waiting.length;
    await act(() => new Promise((turn) => setTimeout(turn, 1)));
  }
}

describe("the reads each page sends before it is first drawn (HEY-366)", () => {
  it.each(PAGE_NAMES)("%s sends the table's rounds, and is drawn once the last has answered", async (page) => {
    const { path, fetch, draw } = PAGES[page]();
    history.replaceState(null, "", path);
    const { fetchWith, waiting } = holding(fetch);
    render(draw(fetchWith));
    const sent = await roundsUntilDrawn(waiting);
    expect(sent).toEqual([["/api/connections"], ...roundsOf(page, RUN_KEY).map((round) => round.toSorted(compareCodeUnits))]);
    expect(isBusy()).toBe(false);
  });
});
