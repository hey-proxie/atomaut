// @ts-check
import type { LeakPattern } from "./generic-leak-patterns.types.ts";
/**
 * This file imports nothing at run time, on purpose (its one import is a type, erased before anything runs): the leak scan runs before any project exists, and `leak-patterns.ts` refuses at import when none does.
 */

/**
 * The two patterns true of any public repository. The IPv4 branches each spell a FULL four-octet shape: an earlier form required only three
 * for the bare-`10` branch and matched an Intel driver INF's platform-version decoration and ordinary npm semver, neither of which is an address.
 * An entry's optional `hint` says what to write instead; a refusal prints it after the value, so a worker does not need a CI round to learn it.
 * The RFC 5737 documentation ranges are not matched by the private-LAN pattern, so they are what a test or fixture can hold.
 * @type {ReadonlyArray<LeakPattern>}
 */
export const GENERIC_LEAK_PATTERNS: ReadonlyArray<LeakPattern> = Object.freeze([
  { name: "private LAN IPv4 address", pattern:
    /\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})\b/,
    hint: "use an RFC 5737 documentation address instead: 192.0.2.0/24, 198.51.100.0/24 or 203.0.113.0/24 (in tests and fixtures too)" },
  { name: "a named SSH private key file", pattern: /~?\/?\.ssh\/[\w.-]+_ed25519\b|~?\/?\.ssh\/id_\w+\b/ },
]);
