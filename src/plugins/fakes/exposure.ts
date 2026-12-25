// @ts-check
import type { Address, Exposure, PortState, ServedPorts, ServeOptions, ServeResult } from "../contracts/exposure.types.ts";

const OK: ServeResult = { status: 0, stdout: "", stderr: "" };

/** The ports a named fake serves the board and the terminal on, unless a test names others. */
export const FAKE_PORTS: ServedPorts = Object.freeze({ ui: 9443, terminal: 9444 });

/** One served entry: the port and path it is served at, the loopback port it proxies to, and whether it is open to the internet. */
type Entry = Readonly<{ port: number; path: string; local: number; funnel: boolean }>;

type FakeState = { name: string | null; ports: ServedPorts; entries: Map<string, Entry>; calls: string[] };

const keyOf = (port: number, path: string | undefined): string => `${port}${path ?? ""}`;

export function createFakeExposure(name: string | null = null, ports: ServedPorts = FAKE_PORTS) {
  const fake: FakeState = { name, ports, entries: new Map<string, Entry>(), calls: [] };
  const exposure: Exposure = { ...addressSeams(fake), ...serveSeams(fake), ...machineSeams(fake) };
  return Object.assign(exposure, { entries: fake.entries, calls: fake.calls });
}

function addressSeams(fake: FakeState): Pick<Exposure, "hosts" | "origins" | "terminal" | "ports" | "readiness" | "served"> {
  return {
    hosts: ({ name: machine, port }: Address) => (fake.name === null ? [] : [machine, `${machine}:${port}`]),
    origins: ({ name: machine, port }: Address) => (fake.name === null ? [] : [`https://${machine}`, `https://${machine}:${port}`]),
    terminal: ({ name: machine, port }: Address) => (fake.name === null ? null : `https://${machine}:${port}/?ws={workspace}&pane={pane}&view=terminal`),
    ports: () => (fake.name === null ? null : fake.ports),
    readiness: () => null,
    served: () => (fake.name === null ? [] : [...new Set([...fake.entries.values()].map((entry) => `${fake.name}:${entry.port}`))]),
  };
}

function serveSeams(fake: FakeState): Pick<Exposure, "serve" | "unserve" | "portState"> {
  return {
    serve: (port, local, options) => serveEntry({ ...options, fake, port, local }),
    unserve: (port, options) => unserveEntry({ ...options, fake, port }),
    portState: (port, local, options) => portStateOf({ ...options, fake, port, local }),
  };
}

function machineSeams(fake: FakeState): Pick<Exposure, "machineName" | "claim"> {
  return {
    async machineName() {
      fake.calls.push("machineName");
      return fake.name;
    },
    claim: (port, local, service) => claimOf({ fake, port, local, service }),
  };
}

const refused = (refusal: string): ServeResult => ({ status: 1, stdout: "", stderr: refusal, refusal });

const refuse = (what: string): ServeResult => refused(`fake exposure: ${what}: this exposure serves on loopback only`);

const notOurs = (key: string, local: number | undefined): ServeResult =>
  refused(`fake exposure: unserve ${key}: the entry does not proxy to ${local === undefined ? "a named loopback port" : `127.0.0.1:${local}`}, so it is not the caller's`);

type ServeRequest = ServeOptions & { fake: FakeState; port: number; local: number };

function serveEntry({ fake, port, local, path = "", funnel = false }: ServeRequest): ServeResult {
  fake.calls.push(`serve ${keyOf(port, path)}${funnel ? " funnel" : ""}`);
  if (fake.name === null) return refuse(`serve ${port}`);
  fake.entries.set(keyOf(port, path), { port, path, local, funnel });
  return OK;
}

type UnserveRequest = ServeOptions & { fake: FakeState; port: number };

function unserveEntry({ fake, port, path = "", local }: UnserveRequest): ServeResult {
  fake.calls.push(`unserve ${keyOf(port, path)}`);
  if (fake.name === null) return refuse(`unserve ${port}`);
  if (local === undefined || fake.entries.get(keyOf(port, path))?.local !== local) return notOurs(keyOf(port, path), local);
  fake.entries.delete(keyOf(port, path));
  return OK;
}

type PortRequest = Pick<ServeOptions, "path"> & { fake: FakeState; port: number; local: number };

function portStateOf({ fake, port, local, path = "" }: PortRequest): PortState {
  const entry = fake.entries.get(keyOf(port, path));
  if (entry === undefined) return { kind: "free", proxy: null, funnel: isOpen(fake, port) };
  return { kind: entry.local === local ? "ours" : "foreign", proxy: `http://127.0.0.1:${entry.local}`, funnel: isOpen(fake, port) };
}

function isOpen(fake: FakeState, port: number): boolean {
  return [...fake.entries.values()].some((entry) => entry.port === port && entry.funnel);
}

function claimOf({ fake, port, local, service }: { fake: FakeState; port: number; local: number; service: string }): string | null {
  const state = portStateOf({ fake, port, local });
  if (state.funnel) return `port ${port} is open to the internet, and the board is never served there: change the ${service} port`;
  if (state.kind === "foreign") return `port ${port} already serves ${state.proxy ?? "another entry"}, and the board will not replace it: change the ${service} port`;
  return null;
}
