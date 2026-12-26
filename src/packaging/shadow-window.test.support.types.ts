import type { CANDIDATES } from "./shadow-window.test.support.ts";

/** The scratch rig of one test: a root with a live state directory, a copy and a record, and a function that writes one named candidate module. */
export type Rig = { root: string; live: string; copy: string; record: string; candidate: (name: keyof typeof CANDIDATES) => string };

/** A test body that runs with a rig. */
export type RigBody = (fixture: Rig) => void;

/** Reads one line of a file: by default `JSON.parse`. */
export type LineReader = (line: string) => any;

/** The options of a tick that carries a Map with a blocker clearing: whether its args go through the tap's own encoder. */
export type ClosingsTickOptions = { tagged: boolean };
