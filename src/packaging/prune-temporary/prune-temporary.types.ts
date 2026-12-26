/** One refusal check: a path under the root, the family override it is classified with, and the reason it must give. */
export type RefusedUnderCase = { root: string; path: string; override: object; reason: RegExp; };
