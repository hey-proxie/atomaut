import type { HerdrAsync } from "../pool/pool-herdr.types.ts";
import type { PoolDependencies } from "../pool/pool-seams.types.ts";
import type { Terminals } from "./index.types.ts";

/**
 * What herdr's implementation is made of: a pool's context is one, and so is a smaller host that has only `herdrCall` and the session. A seam a host lacks is `herdrCall`.
 * `runScopes` is not read here; it is named so that a host whose `deps` holds only that is accepted.
 */
export type HerdrHost = Readonly<{
  herdrCall: HerdrAsync;
  herdrAsync?: HerdrAsync;
  herdrProbe?: HerdrAsync;
  settings: Readonly<{ herdrSession: string }>;
  wait?: (ms: number) => Promise<void>;
  runTmpBase?: string | undefined;
  memory?: PoolDependencies["memory"];
  deps?: Pick<PoolDependencies, "herdrService" | "startServer" | "runScopes">;
}>;

/** A host that may bring its own implementation. */
export type TerminalHost = HerdrHost & Readonly<{ terminals?: Terminals }>;
