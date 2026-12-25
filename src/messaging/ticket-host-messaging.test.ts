// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- reads and writes host files and project declarations in temporary directories; the voice servers are a fake `fetch` and `ffmpeg` is a script in a temporary `PATH`, so nothing here reaches a network, `gh` or a microphone
/**
 * HEY-102: A TICKET-ONLY HOST SETS MESSAGING IN `tickets.messaging` OF ITS HOST FILE, AND DOCTOR CHECKS VOICE THERE.
 *
 * A ticket-only host (`hasTicketOnlyShape`) has no project, so there was no `project.json` to hold `provider: "voice"`. Its messaging is the `tickets.messaging` key of its host file, read
 * by the one parser the project's key goes through. Each test is one acceptance scenario of the ticket:
 *
 *  1. `tickets.messaging` naming voice and `liveDelivery: ["liaison"]` is what `messaging:listen` reads, and it listens with no GitHub account declared: the host's services declare none, and its listener writes nothing to GitHub.
 *  2. A ticket-only host with no `tickets.messaging`: `messaging:listen` says OFF, says where messaging is set and exits 0 (HEY-374; it refused until then, and launchd started it again for ever).
 *  3. A setting the provider refuses is refused with the project key's own reason, naming `tickets.messaging.<field>`.
 *  4. Doctor's four voice rows run on a ticket-only host and fail by name as on a project host, and no fix line names `project.json`.
 *  5. A host with a project reads `project.json` as before, and its `tickets.messaging` is refused and never read as messaging.
 *  6. `atomaut plugin install voice` writes `tickets.messaging` into the host file and leaves `host.json.bak`.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { attempt } from "../lib/attempt.ts";
import { messagingChecksOfFile, messagingStateOf, messagingStateOfFile } from "../plugins/messaging-state.ts";
import { runPlugin } from "../plugins/cli.ts";
import { buildCatalog } from "../plugins/registry.ts";
import { TICKET_ONLY_CHECKOUT } from "../project/project-config.ts";
import { parseTicketSettings } from "../ticket-mode/settings/settings.ts";
import { ticketHostMessagingRefusal } from "../ticket-mode/settings-view/settings-verdict.ts";
import { recordMicrophoneState } from "../../plugins/voice/microphone-state.ts";
import { MessagingConfigRefusal, parseMessagingConfig, readMessagingConfig, readTicketHostMessagingConfig } from "./config.ts";
import { listenerGithub, main, stateDirectory } from "./listen.ts";
import { loadMessagingModule, messagingPluginDeps as messagingPluginDependencies, pluginSettingsOf } from "./providers/plugin.ts";
import type { ConfigRead, PossiblyAsync, ProjectHost } from "./ticket-host-messaging.types.ts";

const scratch = mkdtempSync(join(tmpdir(), "ticket-host-messaging-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const directoryCounter = { count: 0 };

/** Asserts that `value`, read from `tickets.messaging`, is refused with the reason the project's `messaging` key gives it, naming `tickets.messaging.<field>`, where `field` is the setting refused. */
function assertRefusedAsTheProjectKeyIs(field: string, value: Record<string, unknown>): void {
  const hostPath = ticketHost(value);
  const onHost = refusalOf(() => readTicketHostMessagingConfig(hostPath, { home: "/home/a" }));
  const onProject = refusalOf(() => parseMessagingConfig({ messaging: value }, { source: "/p/.agent-org/project.json", home: "/home/a" }));
  assert.equal(onHost.field, `tickets.messaging.${field}`);
  assert.equal(onProject.field, `messaging.${field}`);
  assert.equal(onHost.message, onProject.message.replace("/p/.agent-org/project.json: messaging.", () => `${hostPath}: tickets.messaging.`), `the reason for ${field} is the project key's own`);
}

/** A ticket-only host file: a `tickets` block, no `primary` and no projects, holding `messaging` when it is given. */
function ticketHost(messaging?: unknown): string {
  const path = join(freshDirectory(), "host.json");
  writeFileSync(path, JSON.stringify({ clones: { app: "/tmp/app" }, tickets: { port: 4899, ...(messaging === undefined ? {} : { messaging }) } }, null, 2));
  return path;
}

/** A new directory in the scratch directory. */
function freshDirectory(): string {
  const directory = join(scratch, `case-${directoryCounter.count++}`);
  mkdirSync(directory);
  return directory;
}

/** A host with a project: its `primary` names a checkout whose `.agent-org/project.json` holds `projectMessaging`, and its `tickets` holds `ticketsMessaging` when given. */
function projectHost(projectMessaging: unknown, ticketsMessaging?: unknown): ProjectHost {
  const directory = freshDirectory();
  const checkout = join(directory, "app");
  mkdirSync(join(checkout, ".agent-org"), { recursive: true });
  writeFileSync(join(checkout, ".agent-org", "project.json"), JSON.stringify({ schema: 1, ...(projectMessaging === undefined ? {} : { messaging: projectMessaging }) }));
  const hostPath = join(directory, "host.json");
  const tickets = { port: 4899, ...(ticketsMessaging === undefined ? {} : { messaging: ticketsMessaging }) };
  writeFileSync(hostPath, JSON.stringify({ schema: 1, primary: "app", projects: [{ id: "app", checkout }], clones: { app: checkout }, tickets }));
  return { hostPath, checkout };
}

/**
 * What `messaging:listen` says and exits with, on a ticket-only host, with no GitHub account unless the environment holds one.
 * @param hostPath the host file of the ticket-only host
 * @param environment the environment besides the host file
 * @param home the `HOME` the listener runs with
 */
async function listenOn(hostPath: string, environment: Record<string, string | undefined> = {}, home = freshDirectory()) {
  const out: string[] = [];
  const error: string[] = [];
  const status = await main({ root: TICKET_ONLY_CHECKOUT, home, env: { ATOMAUT_HOST: hostPath, ...environment }, out: (line) => { out.push(line); }, err: (line) => { error.push(line); } });
  return { status, out: out.join("\n"), err: error.join("\n") };
}

/** A `HOME` whose messaging state directory is a file, so a listener that gets as far as its lock fails there (exit 1) before it loads a provider or opens a microphone. */
function homeWithNoStateDirectory(): string {
  const home = freshDirectory();
  mkdirSync(dirname(stateDirectory(home)), { recursive: true });
  writeFileSync(stateDirectory(home), "not a directory");
  return home;
}

/** The refusal `read` throws; the test fails when it does not refuse, or refuses with anything else. */
function refusalOf(read: ConfigRead): MessagingConfigRefusal {
  const attempted = attempt(read);
  assert.ok(!attempted.ok, "expected a refusal, and the read accepted it");
  assert.ok(attempted.error instanceof MessagingConfigRefusal, `expected a MessagingConfigRefusal, got ${String(attempted.error)}`);
  return attempted.error;
}

test("HEY-102 acceptance 1: tickets.messaging naming voice and liveDelivery liaison is the config messaging:listen reads, with the voice provider", async () => {
  const hostPath = ticketHost({ provider: "voice", liveDelivery: ["liaison"] });
  const config = readTicketHostMessagingConfig(hostPath, { home: freshDirectory() });
  assert.deepEqual(config, { enabled: true, provider: "voice", tokenFile: null, chairmanFile: null, announcementsFile: null, summary: null, milestones: null, liveDelivery: ["liaison"], plugin: {} });
  const loaded = await loadMessagingModule("voice");
  assert.equal(loaded.plugin.name, "voice", "the provider the config names is the voice plugin");
  const listened = await listenOn(hostPath, {}, homeWithNoStateDirectory());
  assert.equal(listened.status, 1, `it goes on past the config to take its lock, which this HOME's state directory fails: ${listened.err}`);
  assert.doesNotMatch(listened.err, /no GitHub account is declared/, "a ticket-only host's listener is not refused for the account its services do not declare");
  assert.doesNotMatch(`${listened.out}\n${listened.err}`, /OFF|tickets\.messaging/);
});

test("a ticket-only host's listener with no GitHub account starts with a GitHub that refuses every call by #1967, and is never handed the gh of whoever last logged in", async () => {
  const github = listenerGithub({ root: TICKET_ONLY_CHECKOUT, env: {} });
  const row = { repo: "o/r", number: 1 };
  for (const call of [() => github.readRow(row), () => github.comment(row, "x"), () => github.removeLabel(row, "l"), () => github.addLabel(row, "l")]) {
    await assert.rejects(call, /no GitHub account is declared .*refusing to write as whoever `gh` last logged in as \(#1967\)/);
  }
});

test("a host with a project and no GitHub account is still refused before it listens (#1967)", async () => {
  const { hostPath, checkout } = projectHost({ provider: "voice" });
  const error: string[] = [];
  const status = await main({ root: checkout, home: freshDirectory(), env: { ATOMAUT_HOST: hostPath }, out: () => {}, err: (line) => { error.push(line); } });
  assert.equal(status, 2, error.join("\n"));
  assert.match(error.join("\n"), /no GitHub account is declared/);
});

test("HEY-374: a ticket-only host with no tickets.messaging makes messaging:listen say OFF once, say where messaging is set, and exit 0", async () => {
  const hostPath = ticketHost();
  const off = await listenOn(hostPath);
  assert.equal(off.status, 0, off.err);
  assert.equal(off.err, "");
  assert.equal(off.out, `messaging: OFF (no messaging is set in ${hostPath}); nothing to listen for. A ticket-only host sets messaging in its host file's tickets.messaging; \`atomaut plugin install voice\` writes it`);
});

test("HEY-102: tickets.messaging with enabled false is OFF for messaging:listen, and the line names tickets.messaging", async () => {
  const hostPath = ticketHost({ provider: "voice", enabled: false });
  const off = await listenOn(hostPath);
  assert.equal(off.status, 0, off.err);
  assert.match(off.out, /messaging: OFF \(`tickets\.messaging\.enabled` is false in .*host\.json\); nothing to listen for/);
});

test("HEY-102 acceptance 3: a setting the provider refuses is refused with the project key's own reason, naming tickets.messaging.<field>", () => {
  assertRefusedAsTheProjectKeyIs("bogus", { provider: "voice", bogus: 1 });
  assertRefusedAsTheProjectKeyIs("liveDelivery", { provider: "voice", liveDelivery: ["ceo"] });
  assertRefusedAsTheProjectKeyIs("provider", { provider: "no-such-provider" });
  assertRefusedAsTheProjectKeyIs("enabled", { provider: "voice", enabled: "yes" });
  assertRefusedAsTheProjectKeyIs("summary.at", { provider: "voice", summary: { at: "8am" } });
  assert.match(refusalOf(() => readTicketHostMessagingConfig(ticketHost({ provider: "voice", liveDelivery: ["ceo"] }))).message, /"ceo" takes no live delivery \(known: liaison\)/);
});

test("HEY-102: a ticket-only host has no project to hold a milestones file, and says so by name; every other key is the project's", () => {
  const refused = refusalOf(() => readTicketHostMessagingConfig(ticketHost({ provider: "voice", milestones: "milestones.json" })));
  assert.equal(refused.field, "tickets.messaging.milestones");
  assert.match(refused.message, /a ticket-only host has no project to hold a milestones file/);
  const summary = readTicketHostMessagingConfig(ticketHost({ provider: "voice", summary: { at: "07:30" } }));
  assert.deepEqual(summary.enabled && summary.summary, { at: "07:30", timezone: "Europe/London" }, "summary is accepted, as in project.json");
});

test("HEY-102: an unreadable host file and one that is not JSON are refusals naming it, and a host with a project has no tickets.messaging source", () => {
  const missing = join(freshDirectory(), "absent.json");
  assert.equal(refusalOf(() => readTicketHostMessagingConfig(missing)).message, `${missing}: (file): the declaration cannot be read`);
  const broken = join(freshDirectory(), "host.json");
  writeFileSync(broken, "{");
  assert.equal(refusalOf(() => readTicketHostMessagingConfig(broken)).message, `${broken}: (file): it is not valid JSON`);
  const { hostPath } = projectHost(undefined, { provider: "voice" });
  assert.match(refusalOf(() => readTicketHostMessagingConfig(hostPath)).message, /this host declares a project: messaging is set in its project\.json's messaging key/);
});

/** The rows of `messagingChecksOfFile` for the ticket-only host `hostPath` on `machine`. */
const rowsOfTicketHost = (hostPath: string, machine = silentMachine()) => withPath(machine.env.PATH, () => messagingChecksOfFile(hostPath, machine));

/** The rows the voice plugin gives a PROJECT host whose `messaging` key is read from `checkout`, on `machine`: what a project host's doctor shows, asked of the plugin the way doctor asks it. */
async function rowsOfProjectHost(checkout: string, machine = silentMachine()) {
  const config = readMessagingConfig(checkout, { home: machine.home, env: {} });
  assert.ok(config.enabled);
  const { module } = await loadMessagingModule(config.provider);
  return withPath(machine.env.PATH, () => module.doctorChecks(pluginSettingsOf(config), messagingPluginDependencies(machine)));
}

/** Runs `run` with `path` as this process's `PATH`, which is where the program that records is looked for, and puts the old one back. */
async function withPath<T>(path: string, run: PossiblyAsync<T>): Promise<T> {
  const saved = process.env.PATH;
  try {
    process.env.PATH = path;
    return await run();
  } finally {
    process.env.PATH = saved;
  }
}

/** What voice's doctor rows ask of a machine whose servers are unreachable, whose microphone records only zeros and whose listener last heard only silence: the context to run them in. */
function silentMachine() {
  const home = freshDirectory();
  const state = join(home, ".local", "state", "atomaut", "voice");
  assert.equal(recordMicrophoneState(state, { state: "silent", binary: "/usr/bin/node", pid: process.pid, at: "2026-12-15T10:00:00.000Z" }), null);
  const unreachable = (() => Promise.reject(new Error("connection refused"))) as typeof fetch;
  return { home, fetch: unreachable, env: { PATH: pathWithSilentFfmpeg() } };
}

/** A `PATH` whose first directory holds a fake `ffmpeg` that runs, and records nothing but zero bytes: a microphone macOS has not granted. */
function pathWithSilentFfmpeg(): string {
  const directory = freshDirectory();
  const program = join(directory, "ffmpeg");
  writeFileSync(program, "#!/bin/sh\nif [ \"$1\" = \"-version\" ]; then echo ffmpeg version fake; exit 0; fi\nprintf '\\000\\000\\000\\000'\n");
  chmodSync(program, 0o755);
  return `${directory}:/usr/bin:/bin`;
}

const FOUR_VOICE_ROWS = ["voice Whisper", "voice Kokoro", "voice microphone", "voice listener microphone"];

test("HEY-102 acceptance 4: doctor's four voice rows run on a ticket-only host with voice enabled, each failing by name as on a project host, and no fix names project.json", async () => {
  const rows = await rowsOfTicketHost(ticketHost({ provider: "voice" }));
  const failing = rows.filter((row) => !row.ok);
  assert.deepEqual(failing.map((row) => row.name).filter((name) => FOUR_VOICE_ROWS.includes(name)), FOUR_VOICE_ROWS, "each of the four fails, by its own name");
  for (const row of failing) assert.doesNotMatch(row.fix ?? "", /project\.json/, `${row.name}: its fix names a file this host does not have`);
  assert.equal(rows.find((row) => row.name === "voice Whisper")?.fix, "start Whisper, or point it at where it listens: `atomaut plugin config voice sttUrl=<url>`, then restart the listener, which reads its settings when it starts");
  assert.equal(rows.find((row) => row.name === "voice Kokoro")?.fix, "start Kokoro, or point it at where it listens: `atomaut plugin config voice ttsUrl=<url>`, then restart the listener, which reads its settings when it starts");
  assert.match(rows.find((row) => row.name === "voice microphone")?.detail ?? "", /gives only digital silence/);
  assert.match(rows.find((row) => row.name === "voice listener microphone")?.detail ?? "", /hears only digital silence/);
  const project = projectHost({ provider: "voice" });
  assert.deepEqual(rows, await rowsOfProjectHost(project.checkout), "the rows are the ones a project host gets, row for row");
});

test("HEY-102: a ticket-only host with no tickets.messaging, or with it switched off, has no voice rows, and the plugin state says where messaging is set", async () => {
  assert.deepEqual(await messagingChecksOfFile(ticketHost(), { env: {}, home: freshDirectory() }), []);
  assert.deepEqual(await messagingChecksOfFile(ticketHost({ provider: "voice", enabled: false }), { env: {}, home: freshDirectory() }), []);
  const state = await messagingStateOfFile(ticketHost({ provider: "voice", liveDelivery: ["liaison"] }));
  assert.deepEqual(state, { provider: "voice", enabled: true, settings: { liveDelivery: ["liaison"] }, place: { file: "host.json", block: "tickets.messaging" } });
  const unset = await messagingStateOfFile(ticketHost());
  assert.deepEqual(unset, { provider: null, why: "host.json's tickets.messaging is not set, so messaging is off", place: { file: "host.json", block: "tickets.messaging" } });
});

test("HEY-102: the plugin state of a ticket-only host refuses what the config reader refuses, with the reader's own words, and names no provider for it", async () => {
  const malformed = [{ provider: "voice", liveDelivery: ["ceo"] }, { provider: "voice", bogus: 1 }, { provider: "voice", enabled: "yes" }, { provider: "voice", milestones: "x.json" }];
  for (const messaging of malformed) await assertStateRefusesLikeTheReader(ticketHost(messaging));
});

async function assertStateRefusesLikeTheReader(path: string): Promise<void> {
  const refusal = refusalOf(() => readTicketHostMessagingConfig(path, { home: freshDirectory() }));
  const state = await messagingStateOfFile(path);
  assert.equal(state.provider, null, "the state names no provider for a key the reader refuses");
  assert.ok("why" in state && state.why.includes(refusal.message.split(": ").slice(1).join(": ")), `the state says the reader's refusal: ${JSON.stringify(state)}`);
  assert.equal(state.place?.block, "tickets.messaging");
}

test("HEY-102 acceptance 5: a project host reads project.json exactly as before, and its tickets.messaging is refused and never read as messaging", async () => {
  const { hostPath, checkout } = projectHost({ provider: "voice", liveDelivery: ["liaison"] }, { provider: "voice", liveDelivery: [] });
  const config = readMessagingConfig(checkout, { home: freshDirectory(), env: {} });
  assert.ok(config.enabled && config.liveDelivery.length === 1 && config.liveDelivery[0] === "liaison", "the project's key is the one read");
  const host = JSON.parse(readFileSync(hostPath, "utf8")) as Record<string, unknown>;
  assert.throws(() => parseTicketSettings(host, { home: "/home/a" }), /`tickets\.messaging` in the host file is not read on a host that declares a project: messaging is set in its project\.json's messaging key/);
  assert.equal(await ticketHostMessagingRefusal(readFileSync(hostPath, "utf8"), hostPath), null, "the messaging judge leaves a host with a project to the tickets reader");
  const state = await messagingStateOf(host, join(checkout, ".agent-org", "project.json"));
  assert.deepEqual(state, { provider: "voice", enabled: true, settings: { liveDelivery: ["liaison"] } }, "a project host's state is its project's, with no place");
  const stray = projectHost(undefined, { provider: "voice" });
  assert.deepEqual(readMessagingConfig(stray.checkout, { home: freshDirectory(), env: {} }), { enabled: false }, "a stray tickets.messaging on a project host is no source of messaging");
});

/** `atomaut plugin` run with the words `argv` against the host file `hostPath`, with what it said. */
async function plugin(hostPath: string, ...argv: string[]) {
  const out: string[] = [];
  const error: string[] = [];
  const status = await runPlugin(argv, { hostPath, catalog: buildCatalog(), log: (line) => { out.push(line); }, error: (line) => { error.push(line); } });
  return { status, out: out.join("\n"), err: error.join("\n") };
}

test("HEY-102 acceptance 6: atomaut plugin install voice on a ticket-only host writes tickets.messaging into the host file and leaves host.json.bak", async () => {
  const hostPath = ticketHost();
  const before = readFileSync(hostPath, "utf8");
  const installed = await plugin(hostPath, "install", "voice");
  assert.equal(installed.status, 0, installed.err);
  assert.match(installed.out, /installed voice as the messaging/);
  assert.match(installed.out, /tickets\.messaging\.provider: not set -> voice/);
  assert.deepEqual(JSON.parse(readFileSync(hostPath, "utf8")).tickets.messaging, { provider: "voice", enabled: true });
  assert.equal(readFileSync(`${hostPath}.bak`, "utf8"), before, "the file before the change is kept beside it");
  assert.deepEqual(readTicketHostMessagingConfig(hostPath, { home: freshDirectory() }).enabled, true, "what was written is what the reader accepts");
  const listed = await plugin(hostPath, "list");
  assert.match(listed.out, /^messaging: voice \(configured in host\.json's tickets\.messaging\)$/m);
  const again = await plugin(hostPath, "install", "voice");
  assert.equal(again.status, 0, again.err);
  assert.deepEqual(JSON.parse(readFileSync(hostPath, "utf8")).tickets.messaging, { provider: "voice", enabled: true }, "a second install changes nothing");
});

test("HEY-102: plugin config and disable write tickets.messaging, a value the reader refuses is not written, and uninstall removes the key and names host.json.bak", async () => {
  const hostPath = ticketHost();
  await plugin(hostPath, "install", "voice", "--set", "liveDelivery=[\"liaison\"]");
  assert.deepEqual(JSON.parse(readFileSync(hostPath, "utf8")).tickets.messaging, { provider: "voice", enabled: true, liveDelivery: ["liaison"] });
  const text = readFileSync(hostPath, "utf8");
  const refused = await plugin(hostPath, "config", "voice", "liveDelivery=[\"ceo\"]");
  assert.equal(refused.status, 1);
  assert.match(refused.err, /tickets\.messaging\.liveDelivery: "ceo" takes no live delivery/);
  assert.equal(readFileSync(hostPath, "utf8"), text, "nothing the reader refuses is written");
  const configured = await plugin(hostPath, "config", "voice", "inputDevice=1");
  assert.equal(configured.status, 0);
  assert.equal(JSON.parse(readFileSync(hostPath, "utf8")).tickets.messaging.inputDevice, 1);
  const disabled = await plugin(hostPath, "disable", "voice");
  assert.equal(disabled.status, 0);
  assert.equal(JSON.parse(readFileSync(hostPath, "utf8")).tickets.messaging.enabled, false);
  const removed = await plugin(hostPath, "uninstall", "voice");
  assert.match(removed.out, /the whole messaging key goes with it \(its summary and milestones too; host\.json\.bak holds it\)/);
  assert.equal(JSON.parse(readFileSync(hostPath, "utf8")).tickets.messaging, undefined);
  assert.ok(existsSync(`${hostPath}.bak`));
});
