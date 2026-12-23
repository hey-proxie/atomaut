import type { RowsRun } from "../../../src/plugins/contracts/code-host-rows.ts";

/**
 * An operation with a `run` in its request, made to use `own` when the caller hands none.
 * @param operation the operation, which takes a request with its `run`
 * @param own the plugin's own runner, used when the request hands none
 */
export const withOwnRun = <Request extends { run: RowsRun }, Result>(operation: (request: Request) => Result, own: RowsRun) =>
  (request: Omit<Request, "run"> & { run?: RowsRun }): Result => operation({ ...request, run: request.run ?? own } as Request);
