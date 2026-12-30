/**
 * THE LISTENER IS LOADED ONLY WHERE MESSAGING IS SET (HEY-374): a Mac with none had it installed all the same, and launchd started it again every ten seconds for five days.
 * The update and `onboard` unload it here; `atomaut plugin` starts and stops it (`listener-switch.ts`). Linux's listener is the `chairman-listen` host unit, and nothing here touches it.
 * @module
 */
import { attempt, messageOf } from "../../lib/attempt.ts";
import { listenerWanted } from "../../messaging/listen/listener-wanted.ts";
import { hostFilePath } from "../paths.ts";
import type { ConventionsUpdate } from "../programs/plugin-install.types.ts";
import { didUnloadLaunchdService, type ServiceDependencies } from "../service.ts";

const NOTHING: ConventionsUpdate = Object.freeze({ said: [], failed: [] });

/**
 * Unloads a loaded listener on a Mac where no messaging is set, and says so in one line. A listener is left as it is when messaging is on or cannot be read. Never throws.
 * @param services the service manager, files and env of the machine
 */
export function keepListener(services: ServiceDependencies): ConventionsUpdate {
  if (services.platform !== "darwin") return NOTHING;
  const done = attempt(() => unloadWhereOff(services));
  return done.ok ? done.value : { said: [], failed: [`the listener service could not be unloaded: ${messageOf(done.error).split("\n", 1)[0]}. Run \`atomaut stop listener\``] };
}

function unloadWhereOff(services: ServiceDependencies): ConventionsUpdate {
  const hostPath = hostFilePath(services.env, services.home, services.read);
  const wanted = listenerWanted({ hostPath, home: services.home, read: (path) => textOf(services, path) });
  if (wanted !== "off" || !didUnloadLaunchdService("listener", services)) return NOTHING;
  return { said: [`unloaded the listener service: no messaging is set in ${hostPath}. \`atomaut plugin install voice\` sets it up and starts it again`], failed: [] };
}

/** The text of `path` as the reader of `services` gives it. THROWS when it cannot be read. */
function textOf(services: ServiceDependencies, path: string): string {
  const text = services.read(path);
  if (text === null) throw new Error(`${path} cannot be read`);
  return text;
}
