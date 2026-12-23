import { useRef, useState, type Dispatch, type RefObject, type SetStateAction } from "react";
import type { Client } from "../api/client.ts";
import type { ConfigView, SavedChoice } from "../api/types.ts";

/** The parts of the saved choice the Models page changes, one select each. */
export type ChoicePart = keyof SavedChoice;

/** What one control's last save came to, said quietly beside it: nothing yet, in flight, saved, or the server's refusal. */
export type SaveState = Readonly<{ kind: "idle" }> | Readonly<{ kind: "saving" }> | Readonly<{ kind: "saved" }> | Readonly<{ kind: "failed"; sentence: string }>;

const IDLE: SaveState = { kind: "idle" };

export type Choices = Readonly<{
  /** What is saved now, as the instance last said it (the writer's parts are "" while none is chosen, which the select shows as the host default). */
  value: (part: ChoicePart) => string;
  state: (part: ChoicePart) => SaveState;
  /** Saves `part` as the person changed it, and nothing else: `/api/choice` changes only the part it is sent. */
  change: (part: ChoicePart, value: string) => void;
}>;

type Saved = Readonly<{ base: ConfigView; choice: Partial<SavedChoice> }>;

type ChoiceAnswer = Awaited<ReturnType<Client["saveChoice"]>>;

type ChoiceDeps = Readonly<{
  client: Client;
  latest: RefObject<Partial<Record<ChoicePart, number>>>;
  read: RefObject<ConfigView>;
  readAgain: () => void;
  setChosen: Dispatch<SetStateAction<Partial<Record<ChoicePart, string>>>>;
  setSaved: Dispatch<SetStateAction<Saved | null>>;
  setStates: Dispatch<SetStateAction<Partial<Record<ChoicePart, SaveState>>>>;
}>;

/**
 * The model and effort choices, each saved as it changes and never through the review. A select shows what the person chose while its save is in flight, and what is saved once it has
 * answered: a refusal says so beside the select, and the select goes back to the saved value, read again from `/api/config` as today's page does. Each part has its own state, and an
 * answer to a save a later one has replaced is dropped.
 * A save's answer is kept against the config the page last read when it lands, not the one the save started with, since a read that lands during a save replaces the object. A later read of the config is the instance's word again, so it replaces the kept answer.
 * @param client the client that saves the choice.
 * @param config the config as the page last read it.
 * @param readAgain reads `/api/config` again, after a refused save.
 */
export function useChoices(client: Client, config: ConfigView, readAgain: () => void): Choices {
  const [saved, setSaved] = useState<Saved | null>(null);
  const [chosen, setChosen] = useState<Partial<Record<ChoicePart, string>>>({});
  const [states, setStates] = useState<Partial<Record<ChoicePart, SaveState>>>({});
  const latest = useRef<Partial<Record<ChoicePart, number>>>({});
  const read = useLatestRef(config);
  return {
    value: (part) => chosen[part] ?? (saved !== null && saved.base === config ? saved.choice : config.choice)[part] ?? "",
    state: (part) => states[part] ?? IDLE,
    change: (part, value) => void saveChoice({ client, latest, read, readAgain, setChosen, setSaved, setStates }, part, value),
  };
}

function useLatestRef<T>(value: T): RefObject<T> {
  const ref = useRef(value);
  ref.current = value;
  return ref;
}

async function saveChoice(deps: ChoiceDeps, part: ChoicePart, value: string) {
  const { latest } = deps;
  const mine = (latest.current[part] ?? 0) + 1;
  latest.current[part] = mine;
  deps.setChosen((before) => ({ ...before, [part]: value }));
  settleChoice(deps, part, { kind: "saving" });
  const answer = await deps.client.saveChoice({ [part]: value });
  if (deps.latest.current[part] !== mine) return;
  deps.setChosen((before) => Object.fromEntries(Object.entries(before).filter(([name]) => name !== part)));
  recordChoice(deps, part, answer);
}

function recordChoice(deps: ChoiceDeps, part: ChoicePart, answer: ChoiceAnswer) {
  if (answer.ok) {
    deps.setSaved({ base: deps.read.current, choice: answer.data.choice });
    settleChoice(deps, part, { kind: "saved" });
  } else {
    settleChoice(deps, part, { kind: "failed", sentence: answer.refusal });
    deps.readAgain();
  }
}

function settleChoice(deps: ChoiceDeps, part: ChoicePart, state: SaveState) {
  deps.setStates((before) => ({ ...before, [part]: state }));
}
