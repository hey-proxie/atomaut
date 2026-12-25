// @ts-check
import type { Address, Exposure, PortState, ServedPorts, ServeResult } from "../contracts/exposure.types.ts";
import type { ClaimRequest, FakeExposureState, PortRequest, ServeRequest, UnserveRequest } from "./exposure.types.ts";

const OK: ServeResult = { status: 0, stdout: "", stderr: "" };

/** The ports a named fake serves the board and the terminal on, unless a test names others. */
export const FAKE_PORTS: ServedPorts = Object.freeze({ ui: 9443, terminal: 9444 });

const keyOf = (port: number, path = ""): string => `${port}${path}`;

// eslint-disable-next-line unicorn/prefer-options-parameter -- callers in held test folders (src/install, src/ticket-mode) pass the name and ports positionally and cannot be edited now
export function createFakeExposure(name: string | null = null, ports: ServedPorts = FAKE_PORTS) {
  const fake: FakeExposureState = { name, ports, entries: new Map(), calls: [] };
  const exposure: Exposure = { ...addressSeams(fake), ...serveSeams(fake), ...machineSeams(fake) };
  return Object.assign(exposure, { entries: fake.entries, calls: fake.calls });
}

function addressSeams(fake: FakeExposureState): Pick<Exposure, "hosts" | "origins" | "terminal" | "ports" | "readiness" | "served"> {
  return {
    hosts: ({ name: machine, port }: Address) => (fake.name === null ? [] : [machine, `${machine}:${port}`]),
    origins: ({ name: machine, port }: Address) => (fake.name === null ? [] : [`https://${machine}`, `https://${machine}:${port}`]),
    terminal: ({ name: machine, port }: Address) => (fake.name === null ? null : `https://${machine}:${port}/?ws={workspace}&pane={pane}&view=terminal`),
    ports: () => (fake.name === null ? null : fake.ports),
    readiness: () => null,
    served: () => (fake.name === null ? [] : [...new Set(fake.entries.values().map((entry) => `${fake.name}:${entry.port}`))]),
  };
}

function serveSeams(fake: FakeExposureState): Pick<Exposure, "serve" | "unserve" | "portState"> {
  return {
    serve: (port, local, options) => serveEntry({ ...options, fake, port, local }),
    unserve: (port, options) => unserveEntry({ ...options, fake, port }),
    portState: (port, local, options) => portStateOf({ ...options, fake, port, local }),
  };
}

function machineSeams(fake: FakeExposureState): Pick<Exposure, "machineName" | "claim"> {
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

function serveEntry({ fake, port, local, path = "", funnel = false }: ServeRequest): ServeResult {
  fake.calls.push(`serve ${keyOf(port, path)}${funnel ? " funnel" : ""}`);
  if (fake.name === null) return refuse(`serve ${port}`);
  fake.entries.set(keyOf(port, path), { port, path, local, funnel });
  return OK;
}

function unserveEntry({ fake, port, path = "", local }: UnserveRequest): ServeResult {
  fake.calls.push(`unserve ${keyOf(port, path)}`);
  if (fake.name === null) return refuse(`unserve ${port}`);
  if (local === undefined || fake.entries.get(keyOf(port, path))?.local !== local) return notOurs(keyOf(port, path), local);
  fake.entries.delete(keyOf(port, path));
  return OK;
}

function portStateOf({ fake, port, local, path = "" }: PortRequest): PortState {
  const entry = fake.entries.get(keyOf(port, path));
  if (entry === undefined) return { kind: "free", proxy: null, funnel: isOpen(fake, port) };
  return { kind: entry.local === local ? "ours" : "foreign", proxy: `http://127.0.0.1:${entry.local}`, funnel: isOpen(fake, port) };
}

function isOpen(fake: FakeExposureState, port: number): boolean {
  return fake.entries.values().some((entry) => entry.port === port && entry.funnel);
}

function claimOf({ fake, port, local, service }: ClaimRequest): string | null {
  const state = portStateOf({ fake, port, local });
  if (state.funnel) return `port ${port} is open to the internet, and the board is never served there: change the ${service} port`;
  if (state.kind === "foreign") return `port ${port} already serves ${state.proxy ?? "another entry"}, and the board will not replace it: change the ${service} port`;
  return null;
}
