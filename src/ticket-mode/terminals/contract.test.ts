/**
 * One contract for the terminals (HEY-697), over herdr's implementation on the pool's fake herdr and over the double.
 */
import { fakeHerdr } from "../herdr-events/fake-herdr.ts";
import { contractCases } from "./contract-cases.test.support.ts";
import type { Answer, Subject, World } from "./contract-cases.test.support.types.ts";
import { herdrTerminals } from "./herdr-terminals.ts";
import { FAKE_PIDS, terminalsFixture } from "./terminals-fixture.ts";

contractCases({ implementation: "herdr", subject: herdrSubject });

contractCases({ implementation: "the double", subject: doubleSubject });

/** herdr's implementation over the pool's fake herdr, which is told here what that fake does not do by itself: start agents, refuse and go silent. */
function herdrSubject(): Subject {
  const status = new Map<string, string>();
  const world: World = { status, fake: fakeHerdr(status), open: new Map(), refusal: null, lost: null, isCutOff: false, dialogs: new Set(), history: new Map(), prompts: new Map(), keys: new Map() };
  const run = async (arguments_: string[]) => answer(world, arguments_);
  return {
    terminals: herdrTerminals({ herdrCall: run, settings: { herdrSession: "tickets" }, wait: async () => {} }),
    refuseStart: () => { world.refusal = "invalid_agent_name"; },
    loseStart: (isAgentUp) => { world.lost = { isAgentUp }; },
    cutOff: () => { world.isCutOff = true; },
    show: (pane, screen, history) => { world.fake.screens.set(pane, screen); world.history.set(pane, history); },
    showDialog: (pane) => { world.dialogs.add(pane); },
    typed: (pane) => ({ prompts: world.prompts.get(pane) ?? [], keys: world.keys.get(pane) ?? [] }),
    read: (path) => statOf(Number(path.replaceAll(/\D/g, ""))),
    pidsOf: () => FAKE_PIDS,
    keepsHistory: true,
  };
}

const failure = (word: string): Error => Object.assign(new Error("herdr exited 1"), { stderr: JSON.stringify({ error: { code: word } }) });

const unanswered = (): Error => Object.assign(new Error("spawn herdr ETIMEDOUT"), { code: "ETIMEDOUT" });

/** The text of a `/proc/<pid>/stat` of a foreground process, where `pid` is one of the double's. */
const statOf = (pid: number): string => `${pid} (${pid === FAKE_PIDS.claude ? "claude" : "bash"}) S 1 ${pid} ${pid} 0 ${pid}${" 0".repeat(13)} 500`;

function answer(world: World, arguments_: string[]): string {
  if (world.isCutOff) throw unanswered();
  const [noun, verb, target] = arguments_.slice(2);
  const handle = ANSWERS[`${noun} ${verb}`];
  return handle === undefined ? world.fake.run(arguments_) : handle(world, arguments_, String(target));
}

const ANSWERS: Record<string, Answer> = {
  "workspace create": (world, arguments_) => {
    const created = world.fake.run(arguments_);
    const label = String(arguments_[arguments_.indexOf("--label") + 1]);
    world.open.set(JSON.parse(created).result.workspace.workspace_id, label);
    world.status.set(label, "unknown");
    return created;
  },
  "workspace close": (world, arguments_, workspace) => {
    const label = world.open.get(workspace);
    if (label === undefined) throw failure("workspace_not_found");
    world.open.delete(workspace);
    world.status.delete(label);
    return world.fake.run(arguments_);
  },
  "agent start": startAgent,
  "agent read": (world, arguments_, pane) => {
    requirePane(world, pane);
    const text = arguments_.includes("recent") ? world.history.get(pane) ?? "" : world.fake.run(arguments_);
    return tail(text, arguments_);
  },
  "pane read": (world, arguments_, pane) => { requirePane(world, pane); return tail(world.fake.run(arguments_), arguments_); },
  "agent prompt": (world, arguments_, pane) => {
    if (world.dialogs.has(pane)) throw failure("agent_blocked");
    world.prompts.set(pane, [...(world.prompts.get(pane) ?? []), String(arguments_[5])]);
    return world.fake.run(arguments_);
  },
  "agent send-keys": (world, arguments_, pane) => {
    world.keys.set(pane, [...(world.keys.get(pane) ?? []), ...arguments_.slice(5)]);
    return world.fake.run(arguments_);
  },
  "pane list": paneList,
  "pane process-info": () => JSON.stringify({ result: { process_info: { shell_pid: FAKE_PIDS.shell, foreground_processes: [{ name: "claude", pid: FAKE_PIDS.claude }] } } }),
};

function paneList(world: World): string {
  const panes = world.open.keys().map((workspace) => ({ pane_id: `${workspace}:p1` })).toArray();
  return JSON.stringify({ result: { panes } });
}

function startAgent(world: World, arguments_: string[]): string {
  const pane = String(arguments_[arguments_.indexOf("--pane") + 1]);
  const label = String(world.open.get(pane.split(":", 1)[0]));
  const { refusal, lost } = world;
  Object.assign(world, { refusal: null, lost: null });
  if (refusal !== null) throw failure(refusal);
  if (lost?.isAgentUp !== false) world.status.set(label, "idle");
  if (lost !== null) throw unanswered();
  return world.fake.run(arguments_);
}

function requirePane(world: World, pane: string): void {
  if (!world.open.has(pane.split(":", 1)[0])) throw failure("pane_not_found");
}

function tail(text: string, arguments_: readonly string[]): string {
  const at = arguments_.indexOf("--lines");
  return at === -1 ? text : text.split("\n").slice(-Number(arguments_[at + 1])).join("\n");
}

function doubleSubject(): Subject {
  const double = terminalsFixture();
  return {
    terminals: double.terminals,
    refuseStart: () => double.refuseStart("invalid_agent_name"),
    loseStart: (isAgentUp) => double.loseAnswer("start", isAgentUp ? "after" : "before"),
    cutOff: () => double.cutOff(),
    show: (pane, screen, history) => { Object.assign(double.at(pane), { screen, history }); },
    showDialog: (pane) => { double.at(pane).isAsking = true; },
    typed: (pane) => { const { prompts, keys } = double.at(pane); return { prompts, keys }; },
    read: () => "",
    pidsOf: () => FAKE_PIDS,
    keepsHistory: true,
  };
}
