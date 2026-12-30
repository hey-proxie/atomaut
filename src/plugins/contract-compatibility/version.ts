// @ts-check
import type { Concern } from "../concerns.ts";
import type { UnreadMajorOptions } from "./version.types.ts";

/**
 * A contract version as a plugin declares it: `<major>.<minor>`, such as `1.0`.
 * The Claude plugin contract's rule imports this parser, so there is one rule and not two.
 */
export const CONTRACT_VERSION = /^\d+\.\d+$/;

/**
 * The major of a `<major>.<minor>` version: the digits before the dot.
 * @param version a contract version such as `1.0`
 */
export const majorOf = (version: string): number => Number(version.split(".", 1)[0]);

/**
 * Whether `version` has a major in `majors`.
 * A minor only adds, so only the major is compared; a major breaks, so a plugin of another major is refused by name.
 * @param majors the majors this atomaut reads
 * @param version the contract version a plugin declares
 */
export const doesReadMajor = (majors: readonly number[], version: string): boolean => majors.includes(majorOf(version));

/** The majors of each concern's contract this atomaut reads. */
export const READ_MAJORS: Readonly<Record<Concern, readonly number[]>> = Object.freeze({ tracker: [1], codeHost: [5], publisher: [1], reviewer: [2], exposure: [1], messaging: [1] });

/** Whether this atomaut reads the contract `version` of a plugin of `concern`. */
export const doesReadConcernContract = (concern: Concern, version: string): boolean => doesReadMajor(READ_MAJORS[concern], version);

/**
 * The refusal of a plugin whose contract major is not read, naming the plugin, the concern, the version it declares and what this atomaut reads. `reads` is
 * the majors, so a test that reads others gets its own words.
 * @param plugin the plugin's name
 * @param concern the concern the plugin implements
 * @param options the version declared, and the majors it is held against
 * @param options.version the contract version the plugin declares
 * @param options.reads the majors to name, which defaults to the ones this atomaut reads for the concern
 */
export function unreadMajorRefusal(plugin: string, concern: Concern, options: UnreadMajorOptions): string {
  const { version, reads = READ_MAJORS[concern] } = options;
  return `plugin ${plugin} implements ${concern} contract ${version}; this atomaut reads ${concern} ${reads.map((major) => `${major}.x`).join(" and ")}: update atomaut, or use a plugin of a major it reads`;
}
