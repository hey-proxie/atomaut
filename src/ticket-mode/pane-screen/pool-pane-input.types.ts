import type { PoolContext } from "../pool/pool-context.types.ts";
import type { RunPlace } from "../pool/pool-paths.types.ts";
import { type PaneKey } from "./pane-input-limits.ts";

/** What a person or the board types into a pane. */
export type PaneInput =
  | Readonly<{ kind: "text"; text: string }>
  | Readonly<{ kind: "keys"; keys: readonly PaneKey[] }>
  | Readonly<{ kind: "choice"; choice: string }>;

/** What typing into a pane came to. */
export type PaneTyped = Readonly<{ key: string; pane: string; sent: string; screen: string | null }>;

/** Removes the leaks from a pane's text. */
export type Clean = (text: string) => string;

/** The pane a typing goes to, with its context. */
export type Target = Readonly<{ ctx: PoolContext; key: string; name: string; pane: string; clean: Clean }>;

/** A choice picked from a pane's dialog. */
export type Picked = Readonly<{ choice: string; keys: PaneKey[] }>;

/** Who types into a pane: the person or the board. */
export type Typer = "person" | "board";

/** A typing into a pane by someone. */
export type Typing = Readonly<{ key: string; input: PaneInput; by: Typer; onSent?: SentListener }>;

/** Called once herdr took what was typed. */
export type SentListener = () => void;

/** A line the board types, and what is called once it was sent. */
export type SentLine = Readonly<{ text: string; onSent: SentListener }>;

/** Gives a pane's claim back. */
export type Release = () => void;

/** A refusal of a pane input, as the pool says it. */
export type Refusal = { refusal: string };

/** Whether a choice is the one asked for. */
export type ChoiceMatch = (choice: string) => boolean;

/** A run typed into: its name in the log, its place, and what records what was typed. */
export type PaneRun = Readonly<{ key: string; place: RunPlace; record: (typed: PaneTyping) => void }>;

/** What is recorded of a typing into a pane. */
export type PaneTyping = { pane: string; sent: string; by: Typer; answersIdle: boolean };
