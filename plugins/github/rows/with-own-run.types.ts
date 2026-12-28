import type { RowsRun } from "../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";
import type { RunCarrying } from "./index.types.ts";

/** An operation that takes a request, which carries the `run` its `gh` calls go through. */
export type RunRequestOperation<Request extends RunCarrying, Result> = (request: Request) => Result;

/** A request whose `run` may be left out: the plugin's own runner is then used. */
export type OwnRunRequest<Request extends RunCarrying> = Omit<Request, "run"> & { run?: RowsRun };
