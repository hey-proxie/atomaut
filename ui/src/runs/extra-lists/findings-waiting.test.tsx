import { PERSONAL, queueingConfig } from "../../../test/fixtures.ts";
import type { InstanceAnswers, Stand } from "../../../test/fixtures.types.ts";
import { completed, queueWith } from "../../../test/runs/runs-stand.ts";
import type { FilingGroupView, FilingsView } from "../../api/types.ts";
import { pageOn, screen, textOf, waitFor, within } from "../runs-harness.tsx";

/** HEY-160: the Runs page lists the filings the board holds back under their own heading, "Needs you" over those a person decides and "Findings waiting" over the rest, and counts none of them as a run that needs you. */

const run = completed({ key: "HEY-1", title: "A merged run", startedAgo: 60_000 });
const member = (runKey: string, id: string, title: string) => ({ id, runKey, title });
const group = (over: Partial<FilingGroupView> & Pick<FilingGroupView, "id" | "title" | "why">): FilingGroupView =>
  ({ escalation: null, since: null, state: "held", members: [member("HEY-28", over.id, over.title)], ...over });

const PNPM = group({ id: "found:HEY-28:aa", title: "pnpm 12 on the agents host cannot install atomaut", why: "cap",
  members: [member("HEY-28", "found:HEY-28:aa", "pnpm 12 on the agents host cannot install atomaut"), member("HEY-110", "found:HEY-110:bb", "installed-layout fails"), member("HEY-128", "found:HEY-128:cc", "pnpm install is refused"), member("HEY-130", "found:HEY-130:dd", "installed-layout fails on pnpm 12")] });
const JQ = group({ id: "found:HEY-77:ee", title: "ai-server has no jq, so 104 tests skip there", why: "escalation", escalation: "frozen", members: [member("HEY-77", "found:HEY-77:ee", "ai-server has no jq")] });
const FULL = group({ id: "found:HEY-5:ff", title: "a defect held while the tracker is full", why: "tracker-full", members: [{ id: "found:HEY-5:ff", runKey: null, title: "a defect held while the tracker is full" }] });
const MOVED = group({ id: "found:HEY-138:gg", title: "a defect in a moved repository", why: "moved", members: [member("HEY-138", "found:HEY-138:gg", "a defect in a moved repository")] });
const RELEASED = group({ id: "found:HEY-9:hh", title: "a filing a person released", why: "cap", state: "released", at: 1 });

const view = (groups: readonly FilingGroupView[]): FilingsView => ({ at: Date.now(), state: "held", groups });
const standWith = (filings: InstanceAnswers["filings"]): Stand => ({ connections: [PERSONAL], instances: { personal: { config: queueingConfig(), queue: queueWith([run]), ...(filings !== undefined && { filings }) } } });

const region = () => screen.getByRole("region", { name: "Held filings" });
/** The text of each of the section's rows and group headings, top to bottom. */
const rowTexts = () => [...region().querySelectorAll(".runs-extra-row")].map(textOf);

describe("the held filings list", () => {
  it("draws a Needs you heading over the filings held for an escalation item and a Findings waiting heading over the rest, a group of the same defect as one row", async () => {
    await pageOn({ stand: standWith(view([PNPM, JQ, FULL])) });
    await waitFor(() => expect(screen.queryByRole("region", { name: "Held filings" })).not.toBeNull());
    const headings = within(region()).getAllByRole("heading").map(textOf);
    expect(headings).toEqual(["Needs you", "Findings waiting"]);
    expect(rowTexts()).toEqual([
      "Needs you",
      "ai-server has no jq, so 104 tests skip therea person decides: frozen area · found by HEY-77's worker",
      "Findings waiting",
      "pnpm 12 on the agents host cannot install atomautheld by the daily cap · found by HEY-28's worker · and 3 more like it: HEY-110, HEY-128, HEY-130",
      "a defect held while the tracker is fullheld: the tracker is near its issue limit · found by the board",
      "filing_release, filing_dismiss and filing_merge in atomaut mcp act on these",
    ]);
    expect(textOf(region().querySelector(".runs-head-count") as Element)).toBe("3");
  });

  it("says a filing sent to another board waits, and draws no heading with no rows", async () => {
    await pageOn({ stand: standWith(view([MOVED])) });
    await waitFor(() => expect(screen.queryByRole("region", { name: "Held filings" })).not.toBeNull());
    expect(within(region()).getAllByRole("heading").map(textOf)).toEqual(["Findings waiting"]);
    expect(rowTexts()[1]).toBe("a defect in a moved repositoryfor another board: its repository is not one of this board's · found by HEY-138's worker");
  });

  it("draws nothing for a filing a person has released, and nothing at all when none is held", async () => {
    await pageOn({ stand: standWith(view([RELEASED])) });
    await waitFor(() => expect(screen.getAllByText("A merged run").length).toBeGreaterThan(0));
    expect(screen.queryByRole("region", { name: "Held filings" })).toBeNull();
    expect(screen.queryByText(/could not be read/)).toBeNull();
  });

  it("draws one alert in the board's words when the filings could not be read, so a failed read is not taken for nothing held", async () => {
    await pageOn({ stand: standWith({ status: 500, error: "the held filings file is unreadable" }) });
    const alert = await screen.findByText("The held filings could not be read: the held filings file is unreadable");
    expect(alert.getAttribute("role")).toBe("alert");
    expect(screen.queryByRole("region", { name: "Held filings" })).toBeNull();
  });

  it("draws nothing for a board older than the held filings, which has no such route", async () => {
    await pageOn({ stand: standWith(undefined) });
    await waitFor(() => expect(screen.getAllByText("A merged run").length).toBeGreaterThan(0));
    expect(screen.queryByRole("region", { name: "Held filings" })).toBeNull();
    expect(screen.queryByText(/could not be read/)).toBeNull();
  });
});
