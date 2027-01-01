import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";

import { outcomesFetch, outcomesFiles } from "../../test/outcomes/outcomes-stand.ts";
import type { Fetch } from "../api/request.types.ts";
import { OutcomesApp } from "./OutcomesApp.tsx";

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  history.replaceState(null, "", "/outcomes");
});

afterEach(cleanup);

/** The Scorecard section of the page over `fetchWith`. */
async function sectionOn(fetchWith: Fetch) {
  render(<OutcomesApp fetchWith={fetchWith} />);
  return within(await screen.findByRole("region", { name: "Scorecard" }));
}

const standOn = () => outcomesFetch(outcomesFiles());

/** The text of each cell, in `section`, of the row headed `measure`. */
function cellsOf(section: ReturnType<typeof within>, measure: string): string[] {
  const row = section.getByRole("rowheader", { name: measure }).closest("tr");
  return [...(row?.querySelectorAll("th, td") ?? [])].map((cell) => cell.textContent ?? "");
}

const retroReads = (fetchWith: ReturnType<typeof standOn>): string[] => fetchWith.paths.filter((path) => path.includes("/api/retro"));

describe("the Scorecard section (HEY-636)", () => {
  it("labels an estimate, shows the notes, and reads once, a return to the window included", async () => {
    const fetchWith = standOn();
    const section = await sectionOn(fetchWith);
    await section.findByRole("table");
    expect(cellsOf(section, "active human minutes per successful ticket")[1]).toBe("0 min estimate");
    expect(cellsOf(section, "first-pass approval")[4]).toBe("1 left out: no review on record");
    fireEvent.focus(globalThis as unknown as Window);
    expect(retroReads(fetchWith)).toEqual(["/c/here/api/retro"]);
  });

  it("filters its rows by the repository picked", async () => {
    const section = await sectionOn(standOn());
    await section.findByRole("table");
    fireEvent.change(section.getByRole("combobox", { name: "Repository" }), { target: { value: "a11ign/site" } });
    expect(cellsOf(section, "successful tickets per day")[2]).toBe("1 in 7 days");
  });

  it("says a read that answers no scorecard could not be read, and Try again reads again", async () => {
    const answering = standOn();
    const bare: Fetch = async (input, init) => (String(input).includes("/api/retro") ? Response.json({ since: 0, until: 1 }) : answering(input, init));
    const asked: string[] = [];
    const section = await sectionOn(async (input, init) => {
      if (String(input).includes("/api/retro")) asked.push(String(input));
      return bare(input, init);
    });
    const alert = await section.findByRole("alert");
    expect(alert.textContent).toContain("The instance answered with none.");
    fireEvent.click(section.getByRole("button", { name: "Try again" }));
    await section.findByRole("alert");
    expect(asked).toHaveLength(2);
  });
});
