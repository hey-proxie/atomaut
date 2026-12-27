// @ts-check
/**
 * Writes the CPU limits of a look to the user manager (HEY-477): only those that differ from the quota the scope has in the sample, so the board need not remember what it wrote. A refused write stops nothing.
 */
import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import { cpuQuotaArguments } from "../run-scope/scope.ts";
import { cpuLimits } from "./limits.ts";
import type { LimitSeams, LimitsLook, ScopeLimit } from "./limits.types.ts";

export class CpuLimits {
  readonly #seams: LimitSeams;
  #refusedSaid = false;

  /** Limits written through `seams`. */
  constructor(seams: LimitSeams) {
    this.#seams = seams;
  }

  /** Hold each scope of `look` to its limit. A refusal is said once while one lasts. Never rejects. */
  async apply(look: LimitsLook): Promise<void> {
    const quotas = new Map(look.sample.scopes.map((scope) => [scope.scope, scope.quota ?? null]));
    const changed = cpuLimits(look).filter(({ scope, cores }) => quotas.get(scope) !== cores);
    const written = await Promise.all(changed.map((limit) => this.#write(limit)));
    const refusals = written.filter((why) => why !== null);
    if (refusals.length > 0 && !this.#refusedSaid) this.#seams.log(`cpu limits: a scope cannot be held to its cores: ${refusals[0]}`);
    this.#refusedSaid = refusals.length > 0;
  }

  /** Hold `scope` to `cores`, and answer why that was refused, or null. */
  async #write({ scope, cores }: ScopeLimit): Promise<string | null> {
    const written = await attemptAsync(() => this.#seams.busctl(cpuQuotaArguments(scope, cores)));
    return written.ok ? null : `${scope}: ${firstLine(written.error)}`;
  }
}

/** The first line of what `error` says. PURE. */
const firstLine = (error: unknown): string => messageOf(error).split("\n", 1)[0]!;
