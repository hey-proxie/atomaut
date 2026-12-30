import { lines, order, stamp, step } from "./growth.test.support.ts";
import type { Request } from "./growth.types.ts";

export const prompt = (n: number) => ({ type: "user", timestamp: stamp(n), message: { role: "user", content: "carry on" } });

/** A reading that blamed the tool called by the request BEFORE the one measured would call m3's 250 `Grep`; the assertions on it are the negative control of the attribution. */
export const WORKER = lines([
  order(0),
  ...step(1, { id: "m0", read: 0, tools: ["Read"] }),
  ...step(2, { id: "m1", read: 100, tools: ["Bash"] }),
  ...step(3, { id: "m2", read: 150, tools: ["Grep"] }),
  ...step(4, { id: "m3", read: 400, tools: ["Bash", "Read"] }),
  ...step(5, { id: "m4", read: 410 }),
]);

export const byId = (requests: Request[]) => Object.fromEntries(requests.map((request): [string, Request] => [request.id, request]));
