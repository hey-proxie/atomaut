/**
 * Series of the figure store with a secret in a label. They are kept out of what an expression reads, not only out of the answer: a sum or a count over one would tell what its labels hold, one character at a time
 * (`key=~"abc.*"`).
 * @module
 */
import type { LabelList, StoredSeries,StoreInput } from "../door.types.ts";
import { hasSecretIn } from "../hidden.ts";
import { postedToStore } from "../store.ts";

/** Further back than the figure store keeps anything: an expression may read before its window (`offset`, `[30d]`). */
const EVERY_LABEL_MS = 90 * 86_400_000;

const isSecretLabel = (name: string, value: string): boolean => hasSecretIn([value, `${name}=${value}`]);

/** Whether a label of `metric` holds a secret, as its value or as `name=value`. */
export const isSecretSeries = ({ metric }: StoredSeries): boolean => Object.entries(metric).some(([name, value]) => isSecretLabel(name, value));

/**
 * The selector that leaves out every series of the store with a secret label, or null when there is none, asked as `input` says until `signal`. THROWS when the store's labels cannot be listed whole: the read is then refused.
 */
export async function secretExclusion(input: StoreInput, signal: AbortSignal): Promise<string | null> {
  const matchers: string[] = [];
  const names = await listed(input, "labels", signal);
  for (const name of names) matchers.push(...(await exclusionsOf(input, name, signal)));
  return matchers.length === 0 ? null : `{${matchers.join(",")}}`;
}

/** The matchers that leave out the secret values of the label `name`, asked as `input` says until `signal`. */
async function exclusionsOf(input: StoreInput, name: string, signal: AbortSignal): Promise<string[]> {
  const values = await listed(input, `label/${encodeURIComponent(name)}/values`, signal);
  return values.filter((value) => isSecretLabel(name, value)).map((value) => `${name}!=${JSON.stringify(value)}`);
}

/** The list the figure store of `stores` gives at `/api/v1/` and `what`, over everything it kept by `now`, within `limits` and until `signal`. */
async function listed({ stores, limits, now }: StoreInput, what: string, signal: AbortSignal): Promise<string[]> {
  const body = new URLSearchParams({ start: String((now - EVERY_LABEL_MS) / 1000), end: String(now / 1000) });
  const { response, text, isStopped } = await postedToStore({ url: `${stores.metrics}/api/v1/${what}`, body, signal, limits });
  if (isStopped || !response.ok) throw new Error("it could not list its labels");
  return (JSON.parse(text) as LabelList).data;
}
