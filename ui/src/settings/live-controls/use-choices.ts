import { type RefObject, useRef, useState } from "react";

import type { Client } from "../../api/client.ts";
import type { ConfigView } from "../../api/types.ts";
import type { ChoiceAnswer, ChoiceDependencies, ChoicePart, Choices, ReadAgain, Saved, SaveState } from "./use-choices.types.ts";

const IDLE: SaveState = { kind: "idle" };

/**
 * The model and effort choices, each saved as it changes and never through the review. A select shows what the person chose while its save is in flight, and what is saved once it has
 * answered: a refusal says so beside the select, and the select goes back to the saved value, read again from `/api/config` as today's page does. Each part has its own state, and an
 * answer to a save a later one has replaced is dropped.
 * A save's answer is kept against the config the page last read when it lands, not the one the save started with, since a read that lands during a save replaces the object. A later read of the config is the instance's word again, so it replaces the kept answer.
 * @param client the client that saves the choice.
 * @param config the config as the page last read it.
 * @param readAgain reads `/api/config` again, after a refused save.
 */
export function useChoices(client: Client, config: ConfigView, readAgain: ReadAgain): Choices {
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

async function saveChoice(dependencies: ChoiceDependencies, part: ChoicePart, value: string) {
  const { latest } = dependencies;
  const mine = (latest.current[part] ?? 0) + 1;
  latest.current[part] = mine;
  dependencies.setChosen((before) => ({ ...before, [part]: value }));
  settleChoice(dependencies, part, { kind: "saving" });
  const answer = await dependencies.client.saveChoice({ [part]: value });
  if (dependencies.latest.current[part] !== mine) return;
  dependencies.setChosen((before) => Object.fromEntries(Object.entries(before).filter(([name]) => name !== part)));
  recordChoice(dependencies, part, answer);
}

function recordChoice(dependencies: ChoiceDependencies, part: ChoicePart, answer: ChoiceAnswer) {
  if (answer.ok) {
    dependencies.setSaved({ base: dependencies.read.current, choice: answer.data.choice });
    settleChoice(dependencies, part, { kind: "saved" });
  } else {
    settleChoice(dependencies, part, { kind: "failed", sentence: answer.refusal });
    dependencies.readAgain();
  }
}

function settleChoice(dependencies: ChoiceDependencies, part: ChoicePart, state: SaveState) {
  dependencies.setStates((before) => ({ ...before, [part]: state }));
}
