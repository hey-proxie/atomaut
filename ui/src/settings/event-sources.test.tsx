import { describe, expect, it } from "@rstest/core";

import { instanceOf, pageOn, screen, section, standOf, waitFor } from "./settings-harness.tsx";

const ROWS = [
  { repository: "atomaut", source: "webhook", reason: "a delivery from this repository in the last 7 days" },
  { repository: "plugin", source: "poll", reason: "no delivery from this repository in 7 days" },
];

/** The "GitHub changes" section of the Machine page over an instance whose `/api/health` answers `health`, or has no such route. */
async function sectionOn(health?: unknown): Promise<HTMLElement> {
  await pageOn("machine", { stand: standOf(instanceOf(health === undefined ? {} : { health })) });
  await waitFor(() => expect(screen.queryByText("Reading the event sources…")).toBeNull());
  return section("GitHub changes");
}

describe("HEY-287: GitHub changes on the Machine page", () => {
  it("says each repository's source in words, and why, with no control", async () => {
    const shown = await sectionOn({ eventSources: ROWS });
    expect(shown.textContent).toContain("atomautWebhook: a delivery from this repository in the last 7 days");
    expect(shown.textContent).toContain("pluginPolling: no delivery from this repository in 7 days");
    expect(shown.querySelectorAll("button, input, select")).toHaveLength(0);
  });

  it("calls the listener's source gh listen", async () => {
    const shown = await sectionOn({ eventSources: [{ repository: "toolchain", source: "gh-listen", reason: "listening to 1 of 1 open pull request" }] });
    expect(shown.textContent).toContain("toolchaingh listen: listening to 1 of 1 open pull request");
  });

  it("says that no repositories are set up", async () => {
    const shown = await sectionOn({ eventSources: [] });
    expect(shown.textContent).toContain("No repositories are set up on this machine.");
  });

  it.each([["an instance from before the field", {}], ["an instance that does not know them yet", { eventSources: null }], ["a read that fails", undefined]])("says they could not be read for %s, and draws the rest of the page", async (_name, health) => {
    const shown = await sectionOn(health);
    expect(shown.textContent).toContain("The event sources could not be read.");
    expect(screen.getByText(/^Host file/)).toBeDefined();
  });
});
