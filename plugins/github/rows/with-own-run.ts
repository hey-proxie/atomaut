import type { RowsRun } from "../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";
import type { RunCarrying } from "./index.types.ts";
import type { OwnRunRequest, RunRequestOperation } from "./with-own-run.types.ts";

/**
 * An operation with a `run` in its request, made to use `own` when the caller hands none.
 * @param operation the operation, which takes a request with its `run`
 * @param own the plugin's own runner, used when the request hands none
 */
export const withOwnRun = <Request extends RunCarrying, Result>(operation: RunRequestOperation<Request, Result>, own: RowsRun) =>
  (request: OwnRunRequest<Request>): Result => operation({ ...request, run: request.run ?? own } as Request);
