/** What the Properties list says of a run; a row with no value (`worker`, `tokens`, `version`) is not drawn. */
export type Properties = Readonly<{ repos: string; model: string; plan: string; worker: string | null; tokens: string | null; version: string | null }>;
