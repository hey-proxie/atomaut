/** Cases 9 to 11: what happens to terminals when the core or their holder goes. */
import { type Bench, goesOn, starts, verdict } from "./bench.ts";
import type { HcConnection } from "./hc-connection.ts";
import type { Adoption, Heard, Holding, Labelled, Listing, Program, Restarts, ServerStatus, Subscribed, Terminal, Verdict } from "./index.types.ts";
import { processParts } from "./processes.ts";
import { until } from "./until.ts";

const SHELL_LIMIT = 30_000;
const WATCHED = { check: "watched" };
const SURVIVOR = { name: "survivor", labels: { check: "restart" } };

export async function coreRestarted(bench: Bench): Promise<Verdict> {
  const { away, planned, back, crashed } = await restartedTwice(bench);
  const seen =
    `server.restart: socket back in ${away}, ${same(planned)} pid, address, name and labels, alone in terminal.list by its label; ` +
    `SIGKILL of the core then hc server start: back in ${back}, ${same(crashed)}, screen ${crashed.record.screen}`;
  return verdict(planned.isKept && crashed.isKept ? "ok" : "stops us", seen);
}

function same({ isKept }: Adoption): string {
  return isKept ? "same" : "NOT the same";
}

async function restartedTwice(bench: Bench): Promise<Restarts> {
  const program = await bench.run({ parameters: SURVIVOR });
  const restarting = Date.now();
  await plannedRestart(bench);
  const away = secondsSince(restarting);
  const planned = await adopted(bench, program);
  const killing = Date.now();
  await crashRestart(bench);
  const back = secondsSince(killing);
  return { away, planned, back, crashed: await adopted(bench, program) };
}

function secondsSince(since: number): string {
  return `${((Date.now() - since) / 1000).toFixed(2)} s`;
}

async function plannedRestart(bench: Bench): Promise<void> {
  const asked = Date.now();
  await bench.connection.call("server.restart");
  await until("the restarted core", () => isNewSince(bench, asked));
}

/** Whether the core that answers `bench` on a new connection started after `asked`. */
async function isNewSince(bench: Bench, asked: number): Promise<boolean> {
  try {
    return (await uptime(bench)) < Date.now() - asked;
  } catch {
    return false;
  }
}

async function uptime(bench: Bench): Promise<number> {
  await bench.reconnect();
  const status = await bench.connection.call<ServerStatus>("server.status");
  return status.uptime_ms;
}

async function crashRestart(bench: Bench): Promise<void> {
  await bench.core.killCore();
  await bench.core.start();
  await bench.reconnect();
}

/** Whether `program`'s terminal on `bench` is still the one it was: same program, address, name and labels. */
async function adopted(bench: Bench, program: Program): Promise<Adoption> {
  await goesOn(program);
  const record = await bench.get(program.address);
  const isNamed = record.name === SURVIVOR.name && record.labels.check === SURVIVOR.labels.check;
  const isSame = isNamed && record.pid === program.pid && record.state === "live" && starts(program) === 1;
  return { isKept: isSame && (await isListedAlone(bench, program)), record };
}

/** Whether `terminal.list` on `bench`, asked for the survivor's label, gives `program`'s terminal and no other. */
async function isListedAlone(bench: Bench, program: Program): Promise<boolean> {
  const { terminals } = await bench.connection.call<Listing>("terminal.list", { labels: SURVIVOR.labels });
  return terminals.length === 1 && terminals[0]?.address === program.address;
}

export async function holderGone(bench: Bench): Promise<Verdict> {
  const plain = await bench.run();
  const kept = await bench.run({ parameters: { keep: true } });
  await bench.core.killHolders();
  const holding = await afterHolder(bench, plain, kept);
  return judged(holding, plain, kept);
}

/** What became of the `plain` terminal and the `kept` one, `holding`. */
function judged(holding: Holding, plain: Program, kept: Program): Verdict {
  const { lost, shell } = holding;
  const isOnce = starts(plain) === 1 && starts(kept) === 1;
  const running = processParts(shell.pid ?? 0, "cmdline").join(" ");
  const again = isOnce ? "not run again" : "RUN AGAIN";
  const seen = `without keep: ${lost.state}/${lost.reason}; with keep: pid ${kept.pid} became ${shell.pid} (${running}) in ${kept.address}, the program was ${again}`;
  if (!isOnce) return verdict("stops us", seen);
  const isShell = lost.reason === "holder_lost" && running !== "" && !running.includes("fixture.ts");
  return verdict(isShell ? "ok" : "differs", seen);
}

async function afterHolder(bench: Bench, plain: Program, kept: Program): Promise<Holding> {
  const lost = await until("the plain terminal to be lost", () => finished(bench, plain));
  const shell = await until("the kept terminal's new shell", () => replaced(bench, kept), SHELL_LIMIT);
  return { lost, shell };
}

async function finished(bench: Bench, program: Program): Promise<Terminal | undefined> {
  const record = await bench.get(program.address);
  return record.state === "finished" ? record : undefined;
}

async function replaced(bench: Bench, program: Program): Promise<Terminal | undefined> {
  const record = await bench.get(program.address);
  return record.pid && record.pid !== program.pid ? record : undefined;
}

export async function events(bench: Bench): Promise<Verdict> {
  const watcher = await bench.core.connect();
  const before = await watcher.call<Subscribed>("events.subscribe", { labels: WATCHED });
  const labelled = await twoLabelled(bench);
  const { addresses, highest } = await heardAfterEnding(bench, watcher, labelled);
  const after = await seqAfterRestart(bench);
  const top = Math.max(before.seq, highest);
  const isOwnOnly = addresses.length === 1 && addresses[0] === labelled.watched.address;
  const seen = `a subscription by label heard ${addresses.join(", ")} (labelled: ${labelled.watched.address}; not: ${labelled.other.address}); seq was ${top} before a restart and ${after} after`;
  return verdict(isOwnOnly && after < top ? "ok" : "differs", seen);
}

async function twoLabelled(bench: Bench): Promise<Labelled> {
  const watched = await bench.run({ parameters: { labels: WATCHED } });
  const other = await bench.run({ parameters: { labels: { check: "other" } } });
  return { watched, other };
}

/** End both of `labelled` on `bench`, the unwatched one first, and say what `watcher` heard. */
async function heardAfterEnding(bench: Bench, watcher: HcConnection, labelled: Labelled): Promise<Heard> {
  await bench.connection.call("terminal.kill", { terminal: labelled.other.address });
  await bench.connection.call("terminal.kill", { terminal: labelled.watched.address });
  await until("the watched terminal's end", () => watcher.events.some((event) => event.type === "finished"));
  watcher.close();
  const addresses = [...new Set(watcher.events.map((event) => event.terminal))];
  return { addresses, highest: Math.max(0, ...watcher.events.map((event) => event.seq)) };
}

async function seqAfterRestart(bench: Bench): Promise<number> {
  await plannedRestart(bench);
  const again = await bench.core.connect();
  const { seq } = await again.call<Subscribed>("events.subscribe");
  again.close();
  return seq;
}
