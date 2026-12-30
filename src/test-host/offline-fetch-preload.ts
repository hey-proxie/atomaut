// @ts-check
/**
 * This file's work happens on import, so it stays apart from `offline-fetch.ts` and `offline-request.ts`, which their tests import.
 * `node:http` and `node:https` are not imported here: rstest keeps a module's named exports as they were when it was first imported, so an import before the patch would leave `request` on the network.
 */
import { syncBuiltinESMExports } from "node:module";

import { offlineFetch } from "./stand-ins/offline-fetch.ts";
import { offlineRequest } from "./stand-ins/offline-request.ts";
import type { Request, Requester } from "./stand-ins/offline-request.types.ts";

Object.assign(globalThis, { fetch: offlineFetch(globalThis.fetch) });

/** `request` and `get` of `module`, off the network. `get` calls a `request` of its own, so it is replaced too. */
function keepOffline(module: Requester): void {
  const offline = offlineRequest(module.request);
  const get = ((...arguments_: Parameters<Request>) => {
    const call = offline(...arguments_);
    call.end();
    return call;
  }) as Request;
  Object.assign(module, { request: offline, get });
}

keepOffline(process.getBuiltinModule("node:http"));
keepOffline(process.getBuiltinModule("node:https") as unknown as Requester);
syncBuiltinESMExports();
