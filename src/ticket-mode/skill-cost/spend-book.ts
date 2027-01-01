/**
 * Spend added up by the model that answered.
 */
import type { ModelSpend, Spend } from "./skill-cost.types.ts";
import { addSpend } from "./units.ts";

export class SpendBook {
  readonly #byModel = new Map<string, Spend>();

  add(model: string, spend: Spend): void {
    this.#byModel.set(model, addSpend(this.#byModel.get(model), spend));
  }

  get spend(): ModelSpend {
    return Object.fromEntries(this.#byModel);
  }
}
