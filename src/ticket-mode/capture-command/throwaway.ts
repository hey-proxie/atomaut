// @ts-check
/**
 * The throwaway instance and board a capture shoots: their files, their two ports, their processes.
 */
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";

import type { CaptureDependencies, PortWait, RemovesExitCleanup, Running, StartedBoard, Throwaway, ThrowawayFacts } from "../capture-command.types.ts";
import { DOCTOR_ROWS_ENV } from "../doctor-rows/write.ts";
import { HOST_FILE_ENV } from "../jobserver/ticket-state-directory.ts";
import { captureHost,CaptureRefusalError, HERDR_STUB } from "../ui-server/capture.ts";

/** How long each child may take to answer on its port before the capture is refused, with what it printed. */
const START_MS = 30_000;

const POLL_MS = 100;

/** The Linear key the throwaway tracker reads: a placeholder, never a real key. */
const PLACEHOLDER_KEY = "capture-placeholder\n";

/**
 * The last lines a child printed, for a refusal to name, or what it printed nothing.
 * @param child the child whose stderr is read
 */
const lastLines = (child: Running): string => child.stderr().trim().split("\n").slice(-3).join(" | ") || "it printed nothing";

export function cleanUpOnExit(directory: string, children: Running[], dependencies: CaptureDependencies): RemovesExitCleanup {
  const onExit = () => {
    for (const child of children) child.kill();
    dependencies.remove(directory);
  };
  process.on("exit", onExit);
  return () => {
    process.off("exit", onExit);
  };
}

export async function endThrowaway(directory: string, children: Running[], dependencies: CaptureDependencies): Promise<void> {
  await Promise.all(children.map((child) => child.stop()));
  dependencies.remove(directory);
}

/**
 * Starts the throwaway instance and board on two free ports, and waits until both answer. Each child is pushed to `children` as it starts, so a caller
 * that fails part-way still stops the ones that started. @returns the host file's path and the board's port.
 * The config directory is the throwaway one, so no `connections.json` is read.
 * @param throwaway the directory the instance and board keep their files in, the children started so far (which the caller stops), the route and size, and the things the capture starts, asks and writes
 */
export async function startThrowaway(throwaway: Throwaway): Promise<StartedBoard> {
  const [port, uiPort] = await twoPorts(throwaway.dependencies);
  const hostPath = prepareThrowaway(throwaway, port, uiPort);
  const environment = throwawayEnvironment(throwaway, hostPath);
  const serve = startTicketCommand(throwaway.dependencies, environment, ["ticket:serve"]);
  throwaway.children.push(serve);
  const ui = startTicketCommand(throwaway.dependencies, environment, ["ticket:ui", "--no-open"]);
  throwaway.children.push(ui);
  await waitForPort({ port, child: serve, name: "ticket:serve", dependencies: throwaway.dependencies });
  await waitForPort({ port: uiPort, child: ui, name: "ticket:ui", dependencies: throwaway.dependencies });
  return { hostPath, uiPort };
}

function prepareThrowaway({ directory, request, dependencies }: Throwaway, port: number, uiPort: number): string {
  const stateDirectory = join(directory, "state");
  const binDirectory = join(directory, "bin");
  mkdirSync(join(stateDirectory, "tickets"), { recursive: true });
  mkdirSync(binDirectory, { recursive: true });
  const hostPath = writeThrowaway(directory, { checkout: dependencies.checkout, stateDir: stateDirectory, binDir: binDirectory, port, uiPort, keyPath: join(directory, "linear-key") });
  if (request.queue !== null) dependencies.copyQueue(request.queue, join(stateDirectory, "tickets", "queue.json"));
  return hostPath;
}

function throwawayEnvironment({ directory, dependencies }: Throwaway, hostPath: string): Record<string, string> {
  return {
    ...Object.fromEntries(Object.entries(dependencies.env).filter((entry): entry is [string, string] => entry[1] !== undefined)),
    [HOST_FILE_ENV]: hostPath,
    XDG_CONFIG_HOME: join(directory, "xdg"),
    [DOCTOR_ROWS_ENV]: "off",
    PATH: `${join(directory, "stub")}${delimiter}${dependencies.env.PATH ?? ""}`,
  };
}

function startTicketCommand(dependencies: CaptureDependencies, environment: Record<string, string>, commandArguments: string[]): Running {
  return dependencies.spawn(process.execPath, [join(dependencies.checkout, "src", "bin.ts"), ...commandArguments], environment);
}

/**
 * Two different free ports: the second is asked for again only when it comes back the same as the first.
 * @param dependencies the function that asks for a free port
 */
async function twoPorts(dependencies: CaptureDependencies): Promise<[number, number]> {
  const first = await dependencies.freePort();
  let second = await dependencies.freePort();
  while (second === first) second = await dependencies.freePort();
  return [first, second];
}

/**
 * Writes the throwaway host file, the placeholder key and the herdr stub into `directory`, and returns the host file's path.
 * A real herdr would start a server that outlives the command, so the stub answers the workspace question with none.
 * @param directory the throwaway directory to write into
 * @param facts the checkout, the state and bin directories, the two ports and the key's path the host file names
 */
function writeThrowaway(directory: string, facts: ThrowawayFacts): string {
  const hostPath = join(directory, "host.json");
  writeFileSync(hostPath, `${JSON.stringify(captureHost(facts), null, 2)}\n`, { mode: 0o600 });
  writeFileSync(facts.keyPath, PLACEHOLDER_KEY, { mode: 0o600 });
  mkdirSync(join(directory, "stub"), { recursive: true });
  const herdr = join(directory, "stub", "herdr");
  writeFileSync(herdr, HERDR_STUB);
  chmodSync(herdr, 0o755);
  return hostPath;
}

/**
 * Waits until `port` answers, or the child has exited, or `START_MS` has passed; the last two are refusals that name what the child said.
 * @param wait the port the child must answer on, the child being waited for, its command name for a refusal to name, and the clock, the port check and the pause between checks
 */
async function waitForPort(wait: PortWait): Promise<void> {
  const { port, child, name, dependencies } = wait;
  const until = dependencies.now() + START_MS;
  while (dependencies.now() < until) {
    if (await hasAnsweredYet(wait)) return;
    await dependencies.sleep(POLL_MS);
  }
  throw new CaptureRefusalError(`${name} did not answer on 127.0.0.1:${port} within ${START_MS / 1000} seconds: ${lastLines(child)}`);
}

async function hasAnsweredYet({ port, child, name, dependencies }: PortWait): Promise<boolean> {
  if (await dependencies.listening(port)) return true;
  if (child.exited()) throw new CaptureRefusalError(`${name} stopped before it answered on 127.0.0.1:${port}: ${lastLines(child)}`);
  return false;
}
