// @ts-check
/** module: an answer kept with the object it depends on (HEY-716). PURE, and it imports nothing but its type. */
import type { Worked } from "./remembered.types.ts";

/**
 * `work`, which works an answer out of one object alone, asked once for each object. THE OBJECT MUST NEVER BE CHANGED IN PLACE: the board's queue and its entries are not, and a part that did not change keeps its reference
 * (`queue-store/settle.ts`), so nothing is ever cleared. An answer is shared by all who ask, so none of them may change it either. PURE.
 * @param work what is worked out of the object
 */
export function rememberedBy<K extends object, V>(work: Worked<K, V>): Worked<K, V> {
  const known = new WeakMap<K, V>();
  return (key) => {
    if (!known.has(key)) known.set(key, work(key));
    return known.get(key) as V;
  };
}
