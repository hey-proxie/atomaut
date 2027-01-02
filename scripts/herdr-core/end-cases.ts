/** Cases 7 and 8: how a program's end is told, and what a closed socket leaves. */
import { type Bench, goesOn, verdict } from "./bench.ts";
import type { HcConnection } from "./hc-connection.ts";
import type { Program, ReadAnswer, Terminal, Verdict } from "./index.types.ts";
import { until } from "./until.ts";

export async function exits(bench: Bench): Promise<Verdict> {
  const watcher = await bench.core.connect();
  await watcher.call("events.subscribe");
  const programs = await endedThreeWays(bench);
  const reasons = await finishedReasons(watcher, programs);
  const records = await Promise.all(programs.map((program) => bench.get(program.address)));
  watcher.close();
  const [zero, seven, ended] = records.map((record) => ending(record));
  const seen = `exit 0: ${zero}; exit 7: ${seven}; terminal.kill: ${ended}; finished events say ${reasons}`;
  return verdict(isAsEnded(records) ? "ok" : "differs", seen);
}

/** Start three programs on `bench`: one exits 0, one exits 7 and one is killed. */
async function endedThreeWays(bench: Bench): Promise<Program[]> {
  const clean = await bench.run({ mode: "exit", programArguments: ["0"] });
  const failed = await bench.run({ mode: "exit", programArguments: ["7"] });
  const killed = await bench.run();
  await bench.connection.call("terminal.kill", { terminal: killed.address });
  return [clean, failed, killed];
}

/** The reason each of `programs` got in its `finished` event on `watcher`, once all have one. */
async function finishedReasons(watcher: HcConnection, programs: Program[]): Promise<string> {
  const event = ({ address }: Program) => watcher.events.find((one) => one.type === "finished" && one.terminal === address);
  await until("the finished events", () => programs.every((program) => event(program)));
  return programs.map((program) => event(program)?.data?.reason).join(", ");
}

function ending({ state, reason, exit_code, signal }: Terminal): string {
  const bySignal = signal ? ` signal ${signal}` : "";
  return `${state}/${reason} exit_code ${exit_code ?? "null"}${bySignal}`;
}

function isAsEnded(records: Terminal[]): boolean {
  const [zero, seven, ended] = records;
  const isAllFinished = records.every((record) => record.state === "finished");
  return isAllFinished && zero?.exit_code === 0 && seven?.exit_code === 7 && ended?.reason === "killed";
}

export async function clientGone(bench: Bench): Promise<Verdict> {
  const program = await bench.run();
  await bench.reconnect();
  await goesOn(program);
  const record = await bench.get(program.address);
  const { text } = await bench.connection.call<ReadAnswer>("terminal.read", { terminal: program.address });
  const isLive = record.state === "live" && record.pid === program.pid && text.includes("fixture ready");
  if (!isLive) return verdict("stops us", `the socket closed: the terminal is ${record.state} with pid ${record.pid}, not live with ${program.pid}, or its screen was not read`);
  return verdict("ok", `the socket closed: the program kept pid ${program.pid} and counted on; a new connection read its screen`);
}
