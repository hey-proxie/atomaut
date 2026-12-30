import { render, waitFor } from "@testing-library/react";

import { compareCodeUnits } from "../../../src/lib/code-unit-order.ts";
import type { SidebarPage } from "../../../src/ticket-mode/after-merge/observe/index.types.ts";
import { SIDEBAR_PAGE_READS } from "../../../src/ticket-mode/after-merge/observe/sidebar-reads.ts";
import { PAGE_NAMES } from "../../../src/ticket-mode/page-reports/page-reports.ts";
import { standFetch } from "../../test/fixtures.ts";
import type { InstanceAnswers, Stand } from "../../test/fixtures.types.ts";
import { HERE } from "../../test/fixtures/stand-defaults.ts";
import { lessonsFetch, lessonsState } from "../../test/lessons/lessons-stand.ts";
import { outcomesFetch, outcomesFiles } from "../../test/outcomes/outcomes-stand.ts";
import { pluginsFetch, pluginsSettings, standOf as pluginsOf } from "../../test/plugins/plugins-stand.ts";
import { runsStand } from "../../test/runs/runs-stand.ts";
import { modelsConfig, settingsFetch, standOf as settingsOf } from "../../test/settings/settings-stand.ts";
import { LessonsApp } from "../lessons/LessonsApp.tsx";
import { OutcomesApp } from "../outcomes/OutcomesApp.tsx";
import { PluginsApp } from "../plugins/PluginsApp.tsx";
import { RunsApp } from "../runs/RunsApp.tsx";
import { SettingsApp } from "../settings/SettingsApp.tsx";
import { answers, BACKLOG, renderOn } from "../tickets/tickets-harness.tsx";
import type { Fetched, SidebarPageCase } from "./sidebar-reads.types.ts";

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

/** An instance that writes tickets, reads scopes on demand and offers the tracker's projects, answering `more` besides. */
const everything = (more: InstanceAnswers = {}): InstanceAnswers => ({
  config: modelsConfig({ writer: true, scopes: true, projects: true }), writer: { runs: [] }, projects: [], people: { people: [], unassigned: 0, total: 0 }, ...more,
});

const here = (more: InstanceAnswers = {}): Stand => ({ connections: [HERE], instances: { here: everything(more) } });

/** The Runs page's runs, on an instance that can do everything. */
const runsHere = (): Stand => here({ queue: runsStand().instances?.personal?.queue });

const tickets = (instance: InstanceAnswers) => renderOn({ connections: [HERE], instances: { here: instance } }).fetchWith;

const settings = (section: "models" | "workers" | "machine"): Fetched => {
  const fetchWith = settingsFetch(here(), settingsOf());
  render(<SettingsApp section={section} fetchWith={fetchWith} />);
  return fetchWith;
};

/**
 * WHAT EACH SIDEBAR PAGE READS AS IT OPENS (HEY-42). The board's `loop-hour` check judges a page by the paths of `sidebar-reads.ts`, so each page is drawn, at its address, on an instance that can do everything, which is
 * what makes every conditional read happen, and the table is held to what it asked for. Tickets is drawn with tickets, which reads their parents, and empty, which reads `/api/pick`.
 */
const PAGES: Readonly<Record<SidebarPage, SidebarPageCase>> = {
  Tickets: { path: "/tickets", open: () => [tickets(answers({ tickets: BACKLOG, ...everything() })), tickets(answers({ tickets: [], ...everything() }))] },
  Runs: { path: "/runs", open: () => {
    const fetchWith = standFetch(runsHere());
    render(<RunsApp fetchWith={fetchWith} />);
    return [fetchWith];
  } },
  Outcomes: { path: "/outcomes", open: () => {
    const fetchWith = outcomesFetch(outcomesFiles(), { stand: here() });
    render(<OutcomesApp fetchWith={fetchWith} />);
    return [fetchWith];
  } },
  Lessons: { path: "/lessons", open: () => {
    const fetchWith = lessonsFetch(lessonsState(), { stand: here() });
    render(<LessonsApp fetchWith={fetchWith} />);
    return [fetchWith];
  } },
  "Settings, Models": { path: "/settings/models", open: () => [settings("models")] },
  "Settings, Workers": { path: "/settings/workers", open: () => [settings("workers")] },
  "Settings, Machine": { path: "/settings/machine", open: () => [settings("machine")] },
  Plugins: { path: "/settings/plugins", open: () => {
    const fetchWith = pluginsFetch(here(), pluginsOf(), pluginsSettings());
    render(<PluginsApp fetchWith={fetchWith} />);
    return [fetchWith];
  } },
};

/** The instance's reads among `fetched`, by path without the connection or the query: not `ticket:ui`'s own, and not the health line's. */
const readsOf = (fetched: readonly Fetched[]): string[] => {
  const paths = fetched.flatMap(({ paths: asked }) => asked).map((path) => path.replace(/^\/c\/[^/]+/, "").split("?", 1)[0]);
  return [...new Set(paths)].filter((path) => path !== "/api/connections" && path !== "/api/health").toSorted(compareCodeUnits);
};

/** How long after the last expected read a page is given to send one the table does not name. */
const SETTLE_MS = 300;

describe("the reads each sidebar page sends as it opens", () => {
  it("has a page for every page the sidebar lists", () => {
    expect(Object.keys(SIDEBAR_PAGE_READS)).toEqual(PAGE_NAMES.filter((page) => page !== "Run detail"));
  });

  it.each(Object.keys(PAGES) as SidebarPage[])("%s reads what the table names for it", async (name) => {
    history.replaceState(null, "", PAGES[name].path);
    const fetched = PAGES[name].open();
    const named = [...SIDEBAR_PAGE_READS[name]].toSorted(compareCodeUnits);
    await waitFor(() => expect(readsOf(fetched)).toEqual(expect.arrayContaining(named)));
    await new Promise((settled) => setTimeout(settled, SETTLE_MS));
    expect(readsOf(fetched)).toEqual(named);
  });
});
