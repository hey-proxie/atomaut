import type { Dispatch, RefObject, SetStateAction } from "react";

import type { Client } from "../../api/client.ts";
import type { ConfigView, SavedChoice } from "../../api/types.ts";

/** The parts of the saved choice the Models page changes, one select each. */
export type ChoicePart = keyof SavedChoice;

/** What one control's last save came to, said quietly beside it: nothing yet, in flight, saved, or the server's refusal. */
export type SaveState = Readonly<{ kind: "idle" }> | Readonly<{ kind: "saving" }> | Readonly<{ kind: "saved" }> | Readonly<{ kind: "failed"; sentence: string }>;

/** The controls of the model and effort choices: what each part says, its save state, and how to change it. */
export type Choices = Readonly<{
  /** What is saved now, as the instance last said it (the writer's parts are "" while none is chosen, which the select shows as the host default). */
  value: (part: ChoicePart) => string;
  state: (part: ChoicePart) => SaveState;
  /** Saves `part` as the person changed it, and nothing else: `/api/choice` changes only the part it is sent. */
  change: (part: ChoicePart, value: string) => void;
}>;

/** Reads `/api/config` again. */
export type ReadAgain = () => void;

/** A save's answer, kept against the config the page last read: the config it was made against, and the choice it saved. */
export type Saved = Readonly<{ base: ConfigView; choice: Partial<SavedChoice> }>;

/** What the instance answers a choice save with. */
export type ChoiceAnswer = Awaited<ReturnType<Client["saveChoice"]>>;

/** What a choice save works from: the client, the latest saves and reads, and the state it sets. */
export type ChoiceDependencies = Readonly<{
  client: Client;
  latest: RefObject<Partial<Record<ChoicePart, number>>>;
  read: RefObject<ConfigView>;
  readAgain: ReadAgain;
  setChosen: Dispatch<SetStateAction<Partial<Record<ChoicePart, string>>>>;
  setSaved: Dispatch<SetStateAction<Saved | null>>;
  setStates: Dispatch<SetStateAction<Partial<Record<ChoicePart, SaveState>>>>;
}>;

/** The answer a test's fake save waits on, which it resolves with the answer it gives. */
export type PendingAnswer = { resolve: (value: unknown) => void };

/** The props of the hook a test renders: the config the choices are read from. */
export type ChoiceHookProps = Readonly<{ config: ConfigView }>;
