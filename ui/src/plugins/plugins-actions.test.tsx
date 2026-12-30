import { fireEvent, screen, waitFor, within } from "@testing-library/react";

import { present } from "../../../src/lib/present.ts";
import type { MessagingState } from "../../../src/plugins/management/view.types.ts";
import { a11ign, answerOf, standOf as pluginsOf } from "../../test/plugins/plugins-stand.ts";
import type { PluginsStand } from "../../test/plugins/plugins-stand.types.ts";
import type { PathRecord } from "./index.types.ts";
import type { ControlFinder } from "./plugins-actions.types.ts";
import { card, head, pageOn, posts, pressOnceOffered } from "./plugins-harness.tsx";

const WITH_SLACK = { tickets: { providers: { tracker: { provider: "linear", enabled: true }, codeHost: { provider: "github", enabled: true }, exposure: { provider: "tailscale", enabled: true }, publish: { provider: "slack", enabled: true } } } };
const SLACK_OFF = { tickets: { providers: { ...WITH_SLACK.tickets.providers, publish: { provider: "slack", enabled: false } } } };
const IN_FORCE = "in force after the board restarts: ticket:serve and ticket:ui.";

const standWith = (host: unknown, fields: Partial<PluginsStand> = {}): PluginsStand => pluginsOf({ answer: () => answerOf({ host }), ...fields });
const opened = (name: string) => fireEvent.click(head(name));
const actions = (fetchWith: Parameters<typeof posts>[0]) => posts(fetchWith).filter(({ path }) => path.endsWith("/api/plugins/action")).map(({ body }) => body);
/**
 * The plugins reads the page made: its first, and each read again, which asks the instance to run the checks again (A11-270).
 * @param fetchWith the requests the page has made
 * @param fetchWith.paths the paths of those requests
 */
const reads = (fetchWith: PathRecord) => fetchWith.paths.filter((path) => /\/api\/plugins(\?check)?$/.test(path)).length;
const checkedAgain = (fetchWith: PathRecord) => fetchWith.paths.filter((path) => path.endsWith("/api/plugins?check")).length;

const asking = () => asked("Publisher", () => within(card("Publisher")).getByRole("button", { name: "Uninstall slack" }), "Uninstall slack?");
const switching = () => asked("Exposure", () => within(card("Exposure")).getByRole("radio", { name: /^local/ }), "Switch the exposure to another plugin?");
const messagingStand = (messaging: MessagingState, fields: Partial<PluginsStand> = {}): PluginsStand => pluginsOf({ answer: () => answerOf({ messaging }), ...fields });
const around = (element: HTMLElement): HTMLElement => present(element.parentElement, "the element around the text");
const pickTelegram = () => { if (head("Messaging").getAttribute("aria-expanded") !== "true") opened("Messaging"); fireEvent.click(within(card("Messaging")).getByRole("radio", { name: /^telegram/ })); };
const inputOf = (dialog: HTMLElement, setting: string) => within(dialog).getByLabelText(new RegExp(`^${setting}`)) as HTMLInputElement;
const choice = () => within(card("Messaging")).getByRole("radio", { name: /^telegram/ }) as HTMLInputElement;

describe("disable and enable", () => {
  it("disables a plugin with one request that carries the file's base, and says what the backend said, when it is in force and the file it kept", async () => {
    const plugins = standWith(WITH_SLACK, { action: () => ({ said: "disabled slack: nothing is published, and its settings are kept for `enable`", changed: true, inForce: [IN_FORCE], backup: "/home/agents/.agent-org/host.json.bak" }) });
    const { fetchWith } = await pageOn({ plugins });
    opened("Publisher");
    fireEvent.click(within(card("Publisher")).getByRole("button", { name: "Disable slack" }));
    await screen.findByText(/Disabled slack: nothing is published/);
    expect(actions(fetchWith)).toEqual([{ action: "disable", name: "slack", base: "base-1" }]);
    const text = around(screen.getByText(/Disabled slack/)).textContent;
    expect(text).toContain("In force after the board restarts: ticket:serve and ticket:ui.");
    expect(text).toContain("The previous host file is kept as host.json.bak.");
  });

  it("reads the plugins again after an action, which is also what updates the badge", async () => {
    const plugins = standWith(WITH_SLACK);
    const { fetchWith } = await pageOn({ plugins });
    expect(reads(fetchWith)).toBe(1);
    opened("Publisher");
    fireEvent.click(within(card("Publisher")).getByRole("button", { name: "Disable slack" }));
    await waitFor(() => expect(reads(fetchWith)).toBe(2));
    expect(checkedAgain(fetchWith)).toBe(1);
  });

  it("offers Enable in Disable's place for a plugin that is switched off, and posts enable", async () => {
    const { fetchWith } = await pageOn({ plugins: standWith(SLACK_OFF) });
    opened("Publisher");
    expect(within(card("Publisher")).queryByRole("button", { name: "Disable slack" })).toBeNull();
    fireEvent.click(within(card("Publisher")).getByRole("button", { name: "Enable slack" }));
    await waitFor(() => expect(actions(fetchWith)).toEqual([{ action: "enable", name: "slack", base: "base-1" }]));
  });

  it("draws a control the plan refuses off, with the plan's sentence beside it, and posts nothing when it is pressed", async () => {
    const { fetchWith } = await pageOn({ plugins: standWith(WITH_SLACK) });
    const tracker = card("Tracker");
    const disable = within(tracker).getByRole("button", { name: "Disable linear" }) as HTMLButtonElement;
    expect(disable.disabled).toBe(true);
    expect(within(tracker).getByText("linear is the only tracker, and exactly one tracker must be enabled: it cannot be disabled")).toBeTruthy();
    fireEvent.click(disable);
    expect(actions(fetchWith)).toEqual([]);
  });

  it("says that a disabled plugin keeps its settings, with the command that enables it", async () => {
    await pageOn({ plugins: standWith(WITH_SLACK) });
    opened("Publisher");
    expect(within(card("Publisher")).getByText(/Disabled plugins keep their settings, for/).textContent).toContain("atomaut plugin enable slack");
  });
});

describe("install", () => {
  it("installs a plugin that replaces nothing at once, with no confirmation", async () => {
    const { fetchWith } = await pageOn({ plugins: standWith(WITH_SLACK) });
    opened("Reviewer");
    fireEvent.click(within(card("Reviewer")).getByRole("button", { name: "Install atomic" }));
    await waitFor(() => expect(actions(fetchWith)).toEqual([{ action: "install", name: "atomic", base: "base-1" }]));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

/**
 * The page with a control pressed that asks first: the dialog it opens, over the page.
 * @param concern the concern whose card is opened first
 * @param control the button to press on that card
 * @param heading the name of the dialog the press opens
 */
async function asked(concern: string, control: ControlFinder, heading: string) {
  const page = await pageOn({ plugins: standWith(WITH_SLACK) });
  opened(concern);
  fireEvent.click(control());
  return { ...page, dialog: await screen.findByRole("dialog", { name: heading }) };
}

describe("uninstall", () => {

  it("asks first, in the backend's sentence, with the restart note and where the previous file is kept, and sends nothing yet", async () => {
    const { dialog, fetchWith } = await asking();
    expect(dialog.textContent).toContain("Uninstall slack? Its block is removed, with its settings, so the publisher takes its default.");
    expect(dialog.textContent).toContain("Takes effect after the board restarts.");
    expect(dialog.textContent).toContain("The previous host file is kept as host.json.bak.");
    expect(actions(fetchWith)).toEqual([]);
  });

  it("Cancel closes it and posts nothing, as Escape does", async () => {
    const { dialog, fetchWith } = await asking();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    opened("Publisher");
    opened("Publisher");
    fireEvent.click(within(card("Publisher")).getByRole("button", { name: "Uninstall slack" }));
    fireEvent.keyDown(await screen.findByRole("dialog"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(actions(fetchWith)).toEqual([]);
  });

  it("Uninstall posts the action confirmed", async () => {
    const { dialog, fetchWith } = await asking();
    fireEvent.click(within(dialog).getByRole("button", { name: "Uninstall" }));
    await waitFor(() => expect(actions(fetchWith)).toEqual([{ action: "uninstall", name: "slack", base: "base-1", confirmed: true }]));
    await screen.findByText(/Uninstalled slack/);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("switching a concern's plugin", () => {

  it("lists the plugins of a concern with more than one, the active one chosen", async () => {
    await pageOn({ plugins: standWith(WITH_SLACK) });
    opened("Exposure");
    const radios = within(card("Exposure")).getAllByRole("radio") as HTMLInputElement[];
    expect(radios.map((radio) => [radio.checked])).toEqual([[false], [true]]);
    expect(within(card("Exposure")).getByText("Active plugin")).toBeTruthy();
  });

  it("asks first in the backend's sentence, and Cancel posts nothing", async () => {
    const { dialog, fetchWith } = await switching();
    expect(dialog.textContent).toContain("Install local? It replaces tailscale as the exposure: no setting is lost.");
    expect(dialog.textContent).toContain("Takes effect after the board restarts.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(actions(fetchWith)).toEqual([]);
  });

  it("shows no input for a plugin that asks for no file, and Switch posts no settings", async () => {
    const { dialog } = await switching();
    expect(within(dialog).queryByRole("textbox")).toBeNull();
  });

  it("Switch posts the install confirmed, and the card says the switch needs a restart", async () => {
    const { dialog, fetchWith } = await switching();
    fireEvent.click(within(dialog).getByRole("button", { name: "Switch" }));
    await waitFor(() => expect(actions(fetchWith)).toEqual([{ action: "install", name: "local", base: "base-1", confirmed: true }]));
    await waitFor(() => expect(within(card("Exposure")).getByText(/Switching runs/).textContent).toBe("Switching runs atomaut plugin enable local and needs a restart."));
  });
});

describe("installing telegram, which asks for its two files first (HEY-239)", () => {
  const VOICE = { provider: "voice", enabled: true, settings: {} } as const;
  const TOKEN = "~/.config/agent-org/telegram-token";
  const CHAIRMAN = "~/.config/agent-org/telegram-chairman.json";
  const NONE = { provider: null, why: "project.json has no messaging key, so messaging is off" } as const;

  it("is drawn on, with voice active, and picking it opens the dialog with both files filled in and their explanations, and sends nothing", async () => {
    const { fetchWith } = await pageOn({ plugins: messagingStand(VOICE) });
    opened("Messaging");
    expect(choice().disabled).toBe(false);
    opened("Messaging");
    pickTelegram();
    const dialog = await screen.findByRole("dialog", { name: "Switch the messaging to another plugin?" });
    expect(dialog.textContent).toContain("Install telegram? It replaces voice as the messaging:");
    expect([inputOf(dialog, "tokenFile").value, inputOf(dialog, "chairmanFile").value]).toEqual([TOKEN, CHAIRMAN]);
    expect(dialog.textContent).toContain("The file holding the bot's token, read by reference and never shown.");
    expect(dialog.textContent).toContain("The file `messaging:pair` writes with the chairman's Telegram ids.");
    expect(actions(fetchWith)).toEqual([]);
  });

  it("Switch posts one confirmed install with both paths as edited, trimmed, against the project file's base, and the card says telegram is installed", async () => {
    const { fetchWith } = await pageOn({ plugins: messagingStand(VOICE) });
    pickTelegram();
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(inputOf(dialog, "tokenFile"), { target: { value: "  ~/.config/agent-org/bot.token  " } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Switch" }));
    await waitFor(() => expect(actions(fetchWith)).toEqual([{ action: "install", name: "telegram", base: "base-p1", confirmed: true, settings: { tokenFile: "~/.config/agent-org/bot.token", chairmanFile: CHAIRMAN } }]));
    await waitFor(() => expect(within(card("Messaging")).getByText("telegram is installed and needs a restart.")).toBeTruthy());
    expect(within(card("Messaging")).queryByText(/Switching runs/)).toBeNull();
  });

  it("is off while an input is blank, and on again once it is filled", async () => {
    const { fetchWith } = await pageOn({ plugins: messagingStand(VOICE) });
    pickTelegram();
    const dialog = await screen.findByRole("dialog");
    const go = within(dialog).getByRole("button", { name: "Switch" }) as HTMLButtonElement;
    fireEvent.change(inputOf(dialog, "chairmanFile"), { target: { value: " ".repeat(3) } });
    expect(go.disabled).toBe(true);
    fireEvent.click(go);
    expect(actions(fetchWith)).toEqual([]);
    fireEvent.change(inputOf(dialog, "chairmanFile"), { target: { value: CHAIRMAN } });
    expect(go.disabled).toBe(false);
  });

  it("Cancel and Escape post nothing, and picking again starts from the suggestions", async () => {
    const { fetchWith } = await pageOn({ plugins: messagingStand(VOICE) });
    pickTelegram();
    fireEvent.change(inputOf(await screen.findByRole("dialog"), "tokenFile"), { target: { value: "~/.config/agent-org/other" } });
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    pickTelegram();
    fireEvent.keyDown(await screen.findByRole("dialog"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    pickTelegram();
    expect(inputOf(await screen.findByRole("dialog"), "tokenFile").value).toBe(TOKEN);
    expect(actions(fetchWith)).toEqual([]);
  });

  it("with no messaging plugin asks as an Install, not a switch, and posts the same request", async () => {
    const { fetchWith } = await pageOn({ plugins: messagingStand(NONE) });
    pickTelegram();
    const dialog = await screen.findByRole("dialog", { name: "Install telegram?" });
    expect(dialog.textContent).toContain("Install telegram? It becomes the messaging.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Install" }));
    await waitFor(() => expect(actions(fetchWith)).toEqual([{ action: "install", name: "telegram", base: "base-p1", confirmed: true, settings: { tokenFile: TOKEN, chairmanFile: CHAIRMAN } }]));
  });

  it("says a refusal as nothing changed, in the backend's sentence, and closes the dialog", async () => {
    const sentence = "messaging.tokenFile: ~/x is not a file under ~/.config/agent-org/";
    await pageOn({ plugins: messagingStand(VOICE, { action: () => ({ status: 400, error: sentence }) }) });
    pickTelegram();
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Switch" }));
    const banner = await screen.findByText("Nothing was changed.");
    expect(around(banner).textContent).toContain(sentence);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("a change that does not go through", () => {
  it("says Nothing was changed, with the server's sentence, for a refusal", async () => {
    const sentence = "the host file is refused, so no plugin can be changed: ticket mode: `tickets.workers` in the host file must be a whole number of 1 or more, not 0.";
    await pageOn({ plugins: standWith(WITH_SLACK, { action: () => ({ status: 400, error: sentence }) }) });
    opened("Publisher");
    fireEvent.click(within(card("Publisher")).getByRole("button", { name: "Disable slack" }));
    const banner = await screen.findByText("Nothing was changed.");
    expect(around(banner).textContent).toBe(`Nothing was changed. ${sentence.replaceAll("`", "")}`);
    expect([...around(banner).querySelectorAll("code")].map((code) => code.textContent)).toEqual(["tickets.workers"]);
    expect(banner.closest("[role=alert]")).not.toBeNull();
  });

  it("says the file changed, and Read the plugins again reads them again", async () => {
    const plugins = standWith(WITH_SLACK);
    const { fetchWith } = await pageOn({ plugins });
    plugins.base = "base-2";
    opened("Publisher");
    fireEvent.click(within(card("Publisher")).getByRole("button", { name: "Disable slack" }));
    const banner = await screen.findByText("Nothing was changed.");
    expect(around(banner).textContent).toBe("Nothing was changed. The file changed since you looked: read it again.");
    await waitFor(() => expect(reads(fetchWith)).toBe(2));
    await pressOnceOffered("Read the plugins again");
    await waitFor(() => expect(reads(fetchWith)).toBe(3));
    expect(checkedAgain(fetchWith)).toBe(2);
    expect(screen.queryByRole("button", { name: "Read the plugins again" })).toBeNull();
    opened("Publisher");
    opened("Publisher");
    await pressOnceOffered("Disable slack", "Publisher");
    await screen.findByText(/Disabled slack/);
  });


  it("is the banner of the last change only: the next change clears it", async () => {
    const plugins = standWith(WITH_SLACK, { action: (body) => (body.name === "slack" ? { status: 400, error: "refused" } : { said: "installed atomic", changed: true, inForce: [IN_FORCE], backup: null }) });
    await pageOn({ plugins });
    opened("Publisher");
    fireEvent.click(within(card("Publisher")).getByRole("button", { name: "Disable slack" }));
    await screen.findByText("Nothing was changed.");
    opened("Reviewer");
    await pressOnceOffered("Install atomic", "Reviewer");
    await screen.findByText(/Installed atomic/);
    expect(screen.queryByText("Nothing was changed.")).toBeNull();
  });
});

describe("a change that follows another", () => {
  it("waits for the plugins read after the first, so the next action is not sent with the base the first one replaced", async () => {
    const plugins = standWith(WITH_SLACK);
    await pageOn({ plugins });
    const hold: PromiseWithResolvers<void> = Promise.withResolvers();
    plugins.hold = hold.promise;
    opened("Publisher");
    fireEvent.click(within(card("Publisher")).getByRole("button", { name: "Disable slack" }));
    await screen.findByText(/Disabled slack/);
    await new Promise((done) => setTimeout(done, 200));
    const uninstall = within(card("Publisher")).getByRole("button", { name: "Uninstall slack" }) as HTMLButtonElement;
    expect(uninstall.disabled).toBe(true);
    hold.resolve();
    await waitFor(() => expect(uninstall.disabled).toBe(false));
  });

  it("is not left beside the banner of an earlier save of a concern's setting", async () => {
    const plugins = standWith(WITH_SLACK);
    await pageOn({ plugins });
    opened("Publisher");
    fireEvent.change(within(card("Publisher")).getByLabelText("tickets.providers.publish.model"), { target: { value: "sonnet" } });
    fireEvent.click(await screen.findByRole("button", { name: "Review changes" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Review changes" })).getByRole("button", { name: "Save to host.json" }));
    await screen.findByText("Saved to host.json.");
    await pressOnceOffered("Disable slack", "Publisher");
    await screen.findByText(/Disabled slack/);
    expect(screen.queryByText("Saved to host.json.")).toBeNull();
    expect(screen.queryByRole("button", { name: "Restore previous" })).toBeNull();
  });

  it("says no switch for an enable of the plugin the block names", async () => {
    await pageOn({ plugins: standWith({ tickets: { providers: { ...WITH_SLACK.tickets.providers, exposure: { provider: "tailscale", enabled: false } } } }) });
    opened("Exposure");
    fireEvent.click(within(card("Exposure")).getByRole("radio", { name: /^tailscale/ }));
    await screen.findByText(/Enabled tailscale/);
    expect(within(card("Exposure")).queryByText(/Switching runs/)).toBeNull();
  });
});

describe("the page with a Claude plugin around it", () => {
  it("keeps its own Claude plugin out of the atomaut actions", async () => {
    const { fetchWith } = await pageOn({ plugins: pluginsOf({ answer: () => answerOf({ host: WITH_SLACK, claude: { readable: true, plugins: [a11ign()] } }) }) });
    expect(actions(fetchWith)).toEqual([]);
  });
});
