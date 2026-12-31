// @ts-check
/** Reads the host file's JSON, and the herdr session and terminal port it names, refusing, by name, a file it cannot use. */
import { hostFilePath } from "../paths.ts";
import { terminalTarget } from "../terminal.ts";
import type { ServiceDependencies } from "./index.types.ts";
import { ServiceRefusalError } from "./service-refusal.ts";

/** The herdr session ticket mode runs in, from the host file: `tickets.herdrSession`, `tickets` when it names none. REFUSES a host file that cannot be read.
 * @param dependencies the machine
 */
export function herdrSessionOfHost(dependencies: ServiceDependencies): string {
  return terminalTarget(hostJson(dependencies, "herdr")).session;
}

/**
 * The host file's JSON, which names the terminal's session and port. REFUSES, naming the file, one that cannot be read or is not a JSON object:
 * a terminal started on the defaults would serve another herdr session and port than the host file means, and say nothing.
 * @param dependencies the machine
 * @param service the service that reads the file, `terminal` by default
 */
export function hostJson(dependencies: ServiceDependencies, service: "terminal" | "herdr" = "terminal"): Record<string, unknown> {
  const path = hostFilePath(dependencies.env, dependencies.home, dependencies.read);
  const text = dependencies.read(path);
  const reads = service === "herdr" ? "its herdr session" : "its herdr session and port";
  if (text === null) throw new ServiceRefusalError(`the ${service} service reads ${reads} from the host file, and ${path} cannot be read. Run \`atomaut onboard\` first.`);
  return parseHostObject(text, `the ${service} service reads ${reads} from the host file, and ${path} is not valid JSON. Fix it, then start the ${service} service again.`,
    `${path} does not hold a JSON object, so the ${service} service has no herdr session${service === "terminal" ? " or port to serve" : ""}`);
}

/** The host file's text as a JSON object. `notJson` and `notObject` are the refusals for text that is not JSON and for JSON that is not an object.
 * @param text the host file's text
 * @param notJson the refusal for text that is not JSON
 * @param notObject the refusal for JSON that is not an object
 */
function parseHostObject(text: string, notJson: string, notObject: string): Record<string, unknown> {
  const parsed = parseJsonOrRefuse(text, notJson);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new ServiceRefusalError(notObject);
  return parsed as Record<string, unknown>;
}

function parseJsonOrRefuse(text: string, refusal: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new ServiceRefusalError(refusal);
  }
}

/**
 * The host file's JSON object, for the exposure's own reads. Null when the file is absent. A file that is there but cannot be read, or is not a JSON
 * object, REFUSES, naming it: a page or terminal must not start, or be left on loopback, on a host file that cannot say whether it is served.
 * @param dependencies the machine
 */
export function hostObject(dependencies: ServiceDependencies): Record<string, unknown> | null {
  const path = hostFilePath(dependencies.env, dependencies.home, dependencies.read);
  const text = dependencies.read(path);
  if (text === null) {
    if (dependencies.exists(path)) throw new ServiceRefusalError(`${path} exists but cannot be read, so the exposure cannot be checked: make it readable, then run the command again`);
    return null;
  }
  return parseHostObject(text, `${path} is not valid JSON, so the exposure cannot be checked: fix it, then run the command again`,
    `${path} does not hold a JSON object, so the exposure cannot be checked: fix it, then run the command again`);
}
