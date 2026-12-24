import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { HERE, type Stand } from "../../test/fixtures.ts";
import { modelsConfig } from "../../test/settings/settings-stand.ts";
import { pluginsFetch, pluginsSettings, standOf as pluginsOf, type PluginsStand } from "../../test/plugins/plugins-stand.ts";
import type { SettingsStand } from "../../test/settings/settings-stand.ts";
import { PluginsApp } from "./PluginsApp.tsx";

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  history.replaceState(null, "", "/settings/plugins");
});

export const standOf = (connection = HERE): Stand => ({ connections: [connection], instances: { [connection.name]: { config: modelsConfig() } } });

type Options = Readonly<{ stand?: Stand; plugins?: PluginsStand; settings?: SettingsStand; ready?: boolean }>;

/**
 * The Plugins page inside the shell over the stand-ins; resolves once the plugins have been drawn.
 * @param options the stand-ins the page is drawn over
 * @param options.stand the instance's stand-in
 * @param options.plugins the plugins the stand-in answers with
 * @param options.settings the settings the stand-in answers with
 * @param options.ready false to resolve before the plugins are drawn
 */
export async function pageOn({ stand = standOf(), plugins = pluginsOf(), settings = pluginsSettings(), ready = true }: Options = {}) {
  const fetchWith = pluginsFetch(stand, plugins, settings);
  const view = render(<PluginsApp fetchWith={fetchWith} />);
  if (ready) await screen.findByRole("tablist", { name: "Plugin kind" });
  if (ready) await waitFor(() => expect(screen.queryByRole("status", { name: "Loading plugins" })).toBeNull());
  return { ...view, fetchWith, plugins, settings };
}

/**
 * The card of a concern or a Claude plugin, by its name.
 * @param name the card's accessible name
 */
export const card = (name: string): HTMLElement => screen.getByRole("region", { name });

/**
 * The card's header button, which opens it.
 * @param name the card's accessible name
 */
export const head = (name: string): HTMLElement => within(card(name)).getAllByRole("button")[0];

/**
 * The requests the page made that changed something, with their methods and bodies.
 * @param fetchWith the stand-in fetch whose requests are read
 * @param fetchWith.requests the requests made, each with its method, path and body
 */
export const posts = (fetchWith: { requests: readonly { method: string; path: string; body?: unknown }[] }) => fetchWith.requests.filter(({ method }) => method === "POST");

/**
 * Presses a button once the page offers it. After a change the page keeps its controls off until it has read the plugins again, and a press on a control that is off does nothing.
 * @param name the button's accessible name
 * @param cardName the card the button is in; the whole page when absent
 */
export async function pressOnceOffered(name: string, cardName?: string): Promise<void> {
  const offered = () => (cardName === undefined ? screen : within(card(cardName))).getByRole<HTMLButtonElement>("button", { name });
  await waitFor(() => expect(offered().disabled).toBe(false));
  fireEvent.click(offered());
}
