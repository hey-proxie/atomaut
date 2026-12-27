// @ts-check
/**
 * Writes the CPU limits of a look to the user manager (HEY-477): only those that differ from the quota the scope has in the sample, so the board need not remember what it wrote. A refused write stops nothing, and a write to a scope that ended since the sample is no refusal (HEY-484).
 */
import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import { cpuQuotaArguments } from "../run-scope/scope.ts";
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

  /** Hold `scope` to `cores`. A write that failed is a refusal unless the scope is loaded no more; when that cannot be asked, it is one. */
  async #write({ scope, cores }: ScopeLimit): Promise<Written> {
    const written = await attemptAsync(() => this.#seams.busctl(cpuQuotaArguments(scope, cores)));
    if (written.ok) return "written";
    const loaded = await attemptAsync(() => this.#seams.isLoaded(scope));
    return loaded.ok && !loaded.value ? "gone" : { refused: `${scope}: ${firstLine(written.error)}` };
  }
}

/** The first line of what `error` says. PURE. */
const firstLine = (error: unknown): string => messageOf(error).split("\n", 1)[0]!;
