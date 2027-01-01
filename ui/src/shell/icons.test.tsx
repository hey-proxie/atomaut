import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { render, screen, waitFor } from "@testing-library/react";

import { standFetch } from "../../test/fixtures.ts";
import { Mark } from "./icons.tsx";
import { ShellFrame } from "./ShellFrame.tsx";
import { ShellProvider } from "./ShellProvider.tsx";

const FAVICON = fileURLToPath(new URL("../../../src/ticket-mode/ui-server/icons/favicon.svg", import.meta.url));
/** The attributes that give a shape its place and form. Colours are the tokens' in the page and written out in the file. */
const GEOMETRY = ["width", "height", "rx", "d", "cx", "cy", "r", "stroke-width", "stroke-linecap", "stroke-linejoin"];

const shapesOf = (svg: Element) => [...svg.children].map((shape) => [shape.tagName.toLowerCase(), ...GEOMETRY.map((name) => shape.getAttribute(name))]);

it("draws the shapes of favicon.svg, so the tab and the header show one mark", () => {
  const favicon = new DOMParser().parseFromString(readFileSync(FAVICON, "utf8"), "image/svg+xml").documentElement;
  const mark = render(<Mark />).container.querySelector("svg") as SVGSVGElement;
  expect(mark.getAttribute("viewBox")).toBe(favicon.getAttribute("viewBox"));
  expect(shapesOf(mark)).toEqual(shapesOf(favicon));
  expect(shapesOf(mark).map(([tag]) => tag)).toEqual(["rect", "path", "circle"]);
});

it("reads the name once in the sidebar and once on the top bar's link: the mark adds nothing", async () => {
  const { container } = render(
    <ShellProvider fetchWith={standFetch({})}>
      <ShellFrame page="tickets">{null}</ShellFrame>
    </ShellProvider>,
  );
  await waitFor(() => expect((screen.getByLabelText("Instance") as HTMLSelectElement).disabled).toBe(false));
  const marks = [...container.querySelectorAll(".mark")];
  expect(marks.map((mark) => mark.getAttribute("aria-hidden"))).toEqual(["true", "true"]);
  const brand = container.querySelector(".brand") as HTMLElement;
  const exposed = [...brand.querySelectorAll("*")].filter((element) => element.closest('[aria-hidden="true"]') === null);
  expect(exposed.filter((element) => element.textContent === "Atomaut")).toHaveLength(1);
  expect(screen.getByRole("link", { name: "Atomaut, Tickets" })).not.toBeNull();
});
