import type { AGENT_KINDS } from "./agent-label.ts";

/** The kinds an `agent:` label may name. */
export type AgentKind = (typeof AGENT_KINDS)[number];

/** A row as the agent label is read from it: its number, its labels, and its body. */
export type AgentRow = { number: number; labels: readonly string[]; body: string };

/** Receives one line that is said about a refusal or a substitution. */
export type Log = (line: string) => void;

/** The options of reading an agent label: the line the refusals are said through. */
export type AgentTierOptions = { log?: Log };

/** An `agent:` label as parsed: the label, the kind it names and the model it names. */
export type ParsedAgentLabel = { label: string; kind: AgentKind; model: string };

/** The kind and the model an `agent:` label spells, before the kind is checked. */
export type SplitLabel = { kind: string; model: string };
