import { render, screen } from "@testing-library/react";

import { standFetch } from "../../test/fixtures.ts";
import type { Failure, Stand } from "../../test/fixtures.types.ts";
import { HERE } from "../../test/fixtures/stand-defaults.ts";
import { lessonsFetch, lessonsState } from "../../test/lessons/lessons-stand.ts";
import { outcomesFetch, outcomesFiles } from "../../test/outcomes/outcomes-stand.ts";
import { pluginsFetch, pluginsSettings, standOf as pluginsOf } from "../../test/plugins/plugins-stand.ts";
import { detailStand } from "../../test/run-detail/run-detail-stand.ts";
import { runsStand } from "../../test/runs/runs-stand.ts";
import { modelsConfig, settingsFetch, standOf as settingsOf } from "../../test/settings/settings-stand.ts";
import { LessonsApp } from "../lessons/LessonsApp.tsx";
import { OutcomesApp } from "../outcomes/OutcomesApp.tsx";
import { PluginsApp } from "../plugins/PluginsApp.tsx";
import { RunsApp } from "../runs/RunsApp.tsx";
import { SettingsApp } from "../settings/SettingsApp.tsx";
import { answers, renderOn, standOf as ticketsStand } from "../tickets/tickets-harness.tsx";
import type { PageFixture } from "./pages-lifecycle.types.ts";

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

const RESTART: Failure = { status: 502, error: "no answer within 30 seconds" };
const REFUSED: Failure = { status: 500, error: "the instance said boom" };

const here = (): Stand => ({ connections: [HERE], instances: { here: { config: modelsConfig() } } });

/** Each page, at its address, drawn over an instance whose read the page waits on fails as `fails`. */
const PAGES: Readonly<Record<string, PageFixture>> = {
  Tickets: { path: "/tickets", draw: (fails) => { renderOn(ticketsStand(answers({ tickets: [], ticketsFail: fails }))); } },
  Runs: { path: "/runs", draw: (fails) => { render(<RunsApp fetchWith={standFetch(runsStand({ queueFails: fails }))} />); } },
  "Run detail": { path: "/runs/A11-183", draw: (fails) => { render(<RunsApp fetchWith={standFetch(detailStand("running", { queueFails: fails }))} />); } },
  Outcomes: { path: "/outcomes", draw: (fails) => { render(<OutcomesApp fetchWith={outcomesFetch(outcomesFiles(), { fails })} />); } },
  Lessons: { path: "/lessons", draw: (fails) => { render(<LessonsApp fetchWith={lessonsFetch(lessonsState(), { fails })} />); } },
  Models: { path: "/settings/models", draw: (fails) => { render(<SettingsApp section="models" fetchWith={settingsFetch(here(), settingsOf({ viewFails: fails }))} />); } },
  Workers: { path: "/settings/workers", draw: (fails) => { render(<SettingsApp section="workers" fetchWith={settingsFetch(here(), settingsOf({ viewFails: fails }))} />); } },
  Machine: { path: "/settings/machine", draw: (fails) => { render(<SettingsApp section="machine" fetchWith={settingsFetch(here(), settingsOf({ viewFails: fails }))} />); } },
  Plugins: { path: "/settings/plugins", draw: (fails) => { render(<PluginsApp fetchWith={pluginsFetch(here(), pluginsOf({ fails }), pluginsSettings())} />); } },
};

describe("every page's first read, when it fails", () => {
  it.each(Object.keys(PAGES))("%s shows the instance's sentence in the shared banner, with Retry", async (name) => {
    history.replaceState(null, "", PAGES[name].path);
    PAGES[name].draw(REFUSED);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("the instance said boom");
    expect(screen.getAllByRole("button", { name: "Retry" }).length).toBeGreaterThan(0);
  });

  it.each(Object.keys(PAGES))("%s shows the quiet Reconnecting line, and no red, while the instance restarts", async (name) => {
    history.replaceState(null, "", PAGES[name].path);
    PAGES[name].draw(RESTART);
    await screen.findByText("Reconnecting…");
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
