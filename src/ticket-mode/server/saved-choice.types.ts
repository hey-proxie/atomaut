import type { SavedChoice } from "../read-routes.ts";

/** A rule that one part of the saved choice is held to: it throws when the value is refused. */
export type ChoiceRule = (value: string) => void;

/** What `/api/choice` answers: the choice as saved. */
export type ChoiceView = Readonly<{ choice: SavedChoice }>;
