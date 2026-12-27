// @ts-check
/**
 * Writes the CPU limits of a look to the user manager (HEY-477): only those that differ from the quota the scope has in the sample, so the board need not remember what it wrote. A refused write stops nothing, and a write to a scope that ended since the sample is no refusal (HEY-484).
 */
import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import { cpuQuotaArguments, isScopeGone } from "../run-scope/scope.ts";
import { cpuLimits } from "./limits.ts";
import type { LimitSeams, LimitsLook, ScopeLimit, Written } from "./limits.types.ts";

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
    const answers = await Promise.all(changed.map((limit) => this.#write(limit)));
    const refusal = answers.find((answer) => typeof answer === "object");
    if (refusal !== undefined && !this.#refusedSaid) this.#seams.log(`cpu limits: a scope cannot be held to its cores: ${refusal.refused}`);
    if (answers.length > 0 && answers.every((answer) => answer === "gone")) return;
    this.#refusedSaid = refusal !== undefined;
  }

  /** Hold `scope` to `cores`. A write that failed is a refusal unless the scope is gone. */
  async #write({ scope, cores }: ScopeLimit): Promise<Written> {
    const written = await attemptAsync(() => this.#seams.busctl(cpuQuotaArguments(scope, cores)));
    if (written.ok) return "written";
    return await isScopeGone(this.#seams, scope) ? "gone" : { refused: `${scope}: ${firstLine(written.error)}` };
  }
}

/** The first line of what `error` says. PURE. */
const firstLine = (error: unknown): string => messageOf(error).split("\n", 1)[0]!;
