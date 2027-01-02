/** What a core must be before a run is started on it (HEY-698). A live run is read, typed to and closed while the generation is the same. */
import type { HcHello } from "./index.types.ts";
import { HC_GENERATION, HC_METHODS, HC_VERSION } from "./protocol.ts";
import { HcUnusableError } from "./unusable.ts";

/**
 * Throws, naming what was found, what is needed and the socket, unless the core that said `hello` is the one a run is started on.
 * @param hello what the core said
 * @param socket its socket
 */
export function assertStartable(hello: HcHello, socket: string): void {
  const missing = HC_METHODS.filter((method) => !hello.methods.includes(method));
  if (hello.version === HC_VERSION && hello.generation === HC_GENERATION && missing.length === 0) return;
  const found = `version ${hello.version}, generation ${hello.generation}${missing.length === 0 ? "" : `, without ${missing.join(", ")}`}`;
  throw new HcUnusableError(`hc at ${socket} is ${found}: a run needs version ${HC_VERSION}, generation ${HC_GENERATION} and ${HC_METHODS.join(", ")}`);
}
