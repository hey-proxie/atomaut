/**
 * Starts the services onboard sets up, in order, and says what became of each: the services onboard requires, and the lines of what started and what did not.
 */
import { type ServiceName, ServiceRefusal, TailnetRefusal } from "../service.ts";
import type { OnboardOutput } from "./onboard-output.types.ts";
import type { ServiceOutcome, ServiceStart, ServiceStarter, ServicesSetUp } from "./service-starts.types.ts";

/** The services onboard REQUIRES: one of these refusing to start fails onboard, and any other is said and passed over. */
const REQUIRED: ReadonlySet<ServiceName> = new Set(["instance", "ui"]);

/**
 * Start `names`, in order.
 * @param names the services to start, in the order given
 * @param start starts one service and says where it runs
 * @returns one line per service
 */
export async function startServices(names: readonly ServiceName[], start: ServiceStarter): Promise<string> {
  const outcomes = await startEach(names, start);
  return outcomes.map(({ line }) => line).join("\n");
}

/**
 * Start `names`, in order.
 * @param names the services to start, in the order given
 * @param start starts one service and says where it runs
 * @returns what became of each
 */
export async function startEach(names: readonly ServiceName[], start: ServiceStarter): Promise<ServiceOutcome[]> {
  const outcomes: ServiceOutcome[] = [];
  for (const name of names) outcomes.push(await startOutcome({ name, start }));
  return outcomes;
}

/**
 * Starts one service and says what became of it. A service that started on loopback and that the exposure does not reach is running, so its message is said as it is.
 * @param service the service and how to start it
 * @param service.name the service to start
 * @param service.start starts the service and says where it runs
 */
async function startOutcome({ name, start }: ServiceStart): Promise<ServiceOutcome> {
  try {
    const unit = await start(name);
    return { name, ok: true, line: `started the ${name} service (${unit.manager} ${unit.id})${unit.address === null ? "" : `, served at ${unit.address}`}`, address: unit.address };
  } catch (error) {
    if (REQUIRED.has(name) || !(error instanceof ServiceRefusal)) throw error;
    return { name, ok: false, line: error instanceof TailnetRefusal ? error.message : `did not start the ${name} service: ${error.message}`, address: null };
  }
}

/** What a person calls each service. */
const SERVICE_WORDS: Readonly<Record<ServiceName, string>> = { herdr: "herdr", instance: "queue", ui: "board", terminal: "worker terminal", "auto-update": "auto-update", watchdog: "watchdog", listener: "voice listener" };

/**
 * The services onboard starts: herdr first, since the instance and the terminal start after it, then the instance and the ui always, the terminal when it is set up, auto-update unless opted out, and the watchdog, which restarts a stalled instance.
 * @param setUp which optional services are set up
 * @param setUp.terminal whether the web terminal is set up
 * @param setUp.autoUpdate whether the auto-update service is registered
 */
export function onboardServices({ terminal, autoUpdate }: ServicesSetUp): ServiceName[] {
  return ["herdr", "instance", "ui", ...(terminal ? ["terminal" as const] : []), ...(autoUpdate ? ["auto-update" as const] : []), "watchdog"];
}

/**
 * Says the services that run in one ✓ line, and each that does not in a ✗ line with what the service said.
 * @param outcomes what became of each service
 * @param say where the lines are said
 */
export function sayServices(outcomes: readonly ServiceOutcome[], say: OnboardOutput): void {
  const running = outcomes.filter(({ ok }) => ok);
  if (running.length > 0) say.done(`Started: ${running.map(({ name }) => SERVICE_WORDS[name]).join(", ")}`, ...running.map(({ line }) => line));
  const failed = outcomes.filter(({ ok }) => !ok);
  for (const { name, line } of failed) say.failed(`The ${SERVICE_WORDS[name]} did not start properly`, line);
}
