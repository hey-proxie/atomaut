import { render, screen, waitFor } from "@testing-library/react";

import type { SettingsPage } from "../../../src/ticket-mode/settings-view/settings-view.types.ts";
import type { InstanceAnswers, Stand } from "../../test/fixtures.types.ts";
import { HERE, queueOf } from "../../test/fixtures/stand-defaults.ts";
import { modelsConfig, settingsFetch, standOf as settingsOf } from "../../test/settings/settings-stand.ts";
import type { QueueView } from "../api/types.ts";
import type { PageOptions } from "./settings-harness.types.ts";
import { SettingsApp } from "./SettingsApp.tsx";
export { PERSONAL } from "../../test/fixtures.ts";
export { config } from "../../test/fixtures/stand-defaults.ts";
export { fireEvent, screen, waitFor, within } from "@testing-library/react";
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  history.replaceState(null, "", "/settings/models");
});

/**
 * The instance's reads: a config that offers models and a planner and a writer, and a queue of workers that are started.
 * @param more the reads that replace the defaults
 */
export const instanceOf = (more: InstanceAnswers = {}): InstanceAnswers => ({ config: modelsConfig(), queue: { ...queueOf(), max: 10, paused: false } as unknown as QueueView, ...more });

export const standOf = (instance: InstanceAnswers = instanceOf(), connection = HERE): Stand => ({ connections: [connection], instances: { [connection.name]: instance } });

/**
 * The page of `section` inside the shell, reading from the stand-in; resolves once the settings have been drawn.
 * @param section the Settings page to draw
 * @param options the stand-ins the page reads from
 * @param options.stand the instance's stand-in
 * @param options.state the settings the stand-in answers with
 * @param options.ready false to resolve before the settings are drawn
 */
export async function pageOn(section: SettingsPage, { stand = standOf(), state = settingsOf(), ready = true }: PageOptions = {}) {
  const fetchWith = settingsFetch(stand, state);
  const view = render(<SettingsApp section={section} fetchWith={fetchWith} />);
  if (ready) {
    await screen.findByText(/^Host file/);
    await waitFor(() => expect(screen.queryByRole("status", { name: "Loading models" })).toBeNull());
  }
  return { ...view, fetchWith, state };
}

export const posts = (fetchWith: ReturnType<typeof settingsFetch>, path: string) => fetchWith.requests.filter((request) => request.method === "POST" && request.path.endsWith(path));
export const reads = (fetchWith: ReturnType<typeof settingsFetch>, path: string) => fetchWith.requests.filter((request) => request.method === "GET" && request.path.endsWith(path));
export const rowOf = (key: string): HTMLElement => {
  const row = document.querySelector<HTMLElement>(`[data-key="${key}"]`);
  if (row === null) throw new Error(`no row for ${key}`);
  return row;
};
export const keysShown = (): string[] => [...document.querySelectorAll<HTMLElement>("[data-key]")].map((row) => row.dataset.key ?? "");
export const inputOf = (key: string): HTMLInputElement => screen.getByLabelText(key) as HTMLInputElement;
export const section = (name: string): HTMLElement => screen.getByRole("heading", { name }).closest("section") as HTMLElement;
