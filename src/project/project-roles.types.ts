/** Where a named role brief is: its path relative to the settings root, and its absolute path. */
export type RoleBriefPath = { relative: string; absolute: string; };

/** A persistent seat's roster entry: its name and brief, the launch fields it MAY declare, and why one of them was refused. */
export type PersistentEntry = {
  name: string;
  brief?: string;
  /** a model id or alias, passed to `--model` */
  model?: string;
  /** one of {@link CLAUDE_EFFORTS}, passed to `--effort` */
  effort?: string;
  /** the WINDOW `--autocompact` takes, which compacts about `AUTO_COMPACT_TRIGGER_MARGIN_TOKENS` below it, NOT the trigger itself */
  autocompact?: number;
  /** set when a declared field is malformed: it names the entry and the field, and the seat is not started with a default in its place */
  refusal?: string;
};

/** One seat as `sessions.json` lists it in `live`, its launch fields not yet checked. */
export type RosterSeat = { name: string, persistent?: boolean, brief?: string, model?: unknown, effort?: unknown, autocompact?: unknown };

/** The roster file `sessions.json`, as it is parsed: its `live` seats. */
export type RosterFile = { live: RosterSeat[] };

/** A roster entry's launch fields, as {@link launchFieldRefusal} checks them. */
export type RosterEntry = { name: string; model?: unknown; effort?: unknown; autocompact?: unknown };

/** The launch fields of a checked roster entry, each present only when the entry declares it. */
export type LaunchFields = { model?: string; effort?: string; autocompact?: number };
