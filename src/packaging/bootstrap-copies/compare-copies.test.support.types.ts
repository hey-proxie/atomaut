import type { Context } from "./copy-check-fixture.ts";
import type { Module } from "./copy-check-fixture.types.ts";

/** What a probe gave: the value it returned, or the message of what it threw. */
export type Outcome = { value: unknown } | { threw: string };

/** One question put to a module, with the fixtures it is asked in. */
export type Probe = (module: Module, context: Context) => unknown;

/** The probes of each exported name of a module, in the order they are run. */
export type Probes = Record<string, Array<Probe>>;

/** The toolchain's module and the copy under test, with the probes both are run on and the fixtures they read. */
export type Sides = { reference: Module; copy: Module; probes: Probes; ctx: Context };

/** A probe with the name it is reported under. */
export type NamedProbe = { name: string; run: Probe };

/** Builds a probe of `changed-files` for a range of commits and its options. */
export type RangeProbe = (range: string[], options?: Record<string, unknown>) => Probe;

/** Replaces the text of a copy of a file, to show that the comparison notices the change. */
export type TextEdit = (text: string) => string;

/** A call whose result is taken once: the function that runs it. */
export type Attempt = () => unknown;

/** The stem, the exported name and the two modules of a check that a replaced export is reported. */
export type ReplacementCheck = { stem: string; name: string; reference: Module; probes: Probes };

/** Where a file of the altered copy is laid out, and the edit applied to the stem's own text. */
export type LayOut = { root: string; stem: string; file: string; edit: TextEdit };
