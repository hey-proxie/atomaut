import { render, waitFor } from "@testing-library/react";

import { present } from "../../../../src/lib/present.ts";
import { standFetch } from "../../../test/fixtures.ts";
import { runsStand } from "../../../test/runs/runs-stand.ts";
import type { Fetch } from "../../api/request.types.ts";
import type { CiWeeksView } from "../../api/types.ts";
import { RunsApp } from "../RunsApp.tsx";

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  history.replaceState(null, "", "/runs");
});

const week = (from: string, weighted: number) => ({ from, weighted, pushes: 12, jobs: 1040 });
const WEEKS: CiWeeksView = { last: week("2026-11-16", 3200), before: week("2026-11-09", 4000), current: week("2026-11-23", 150) };

/** The CI note of a page whose `/api/ci-weeks` answers `answer`, once it is drawn. */
async function noteWhen(answer: Parameters<typeof pageWith>[0]): Promise<HTMLElement> {
  pageWith(answer);
  const bar = await poolBar();
  return waitFor(() => {
    const found = bar.querySelector<HTMLElement>(".pool-ci-weeks");
    expect(found).not.toBeNull();
    return present(found, "the CI weeks in the bar");
  });
}

/** The Runs page with `/api/ci-weeks` answered by `answer`: a view, a status to fail with, or "held" for a read that never answers. */
function pageWith(answer: CiWeeksView | number | "held") {
  const stand = standFetch(runsStand());
  const fetchWith = ((input: RequestInfo | URL, init?: RequestInit) => {
    if (!String(input).endsWith("/api/ci-weeks")) return stand(input, init);
    if (answer === "held") return new Promise<Response>(() => undefined);
    if (typeof answer === "number") return Promise.resolve(Response.json({ error: "no route here" }, { status: answer }));
    return Promise.resolve(Response.json(answer, { status: 200, headers: { "Content-Type": "application/json" } }));
  }) as Fetch;
  return render(<RunsApp fetchWith={fetchWith} />);
}

const poolBar = async (): Promise<HTMLElement> => {
  await waitFor(() => expect(document.querySelector(".pool-bar")).not.toBeNull());
  return present(document.querySelector<HTMLElement>(".pool-bar"), "the bar over the runs");
};

describe("HEY-26: the weekly CI totals on the pool bar", () => {
  it("shows both weeks' weighted minutes, and its title each week's date, pushes and jobs, and the week so far", async () => {
    const note = await noteWhen(WEEKS);
    expect(note.textContent).toBe("CI: last week 3,200 wm · week before 4,000 wm");
    expect(note.getAttribute("title")).toBe([
      "week of 2026-11-16: 3,200 weighted min, pushes: 12, jobs: 1,040",
      "week of 2026-11-09: 4,000 weighted min, pushes: 12, jobs: 1,040",
      "week of 2026-11-23 so far: 150 weighted min, pushes: 12, jobs: 1,040",
    ].join("\n"));
  });

  it("shows only the week it recorded", async () => {
    const note = await noteWhen({ ...WEEKS, before: null });
    expect(note.textContent).toBe("CI: last week 3,200 wm");
  });

  it("says no full week is recorded yet, never 0", async () => {
    const note = await noteWhen({ ...WEEKS, last: null, before: null });
    expect(note.textContent).toBe("CI: no full week recorded yet");
    expect(note.getAttribute("title")).toBe("week of 2026-11-23 so far: 150 weighted min, pushes: 12, jobs: 1,040");
  });

  it("says an unreadable ledger cannot be read, with the reason", async () => {
    const unreadable = await noteWhen({ unreadable: "/state/tickets/ci-days.json cannot be read (bad)" });
    expect([unreadable.textContent, unreadable.getAttribute("title")]).toEqual(["CI weeks: cannot be read", "/state/tickets/ci-days.json cannot be read (bad)"]);
  });

  it("says a read that failed cannot be read, with its refusal", async () => {
    const failed = await noteWhen(500);
    expect([failed.textContent, failed.getAttribute("title")]).toEqual(["CI weeks: cannot be read", "no route here"]);
  });

  it("draws nothing while the first read is under way", async () => {
    pageWith("held");
    const bar = await poolBar();
    expect(bar.querySelector(".pool-ci-weeks")).toBeNull();
  });
});
