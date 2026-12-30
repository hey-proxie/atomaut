import type { ShownUpdateView } from "./update-model.types.ts";
import type { Screen, Step } from "./update-screen.types.ts";

/** What the Updating screen draws: the update to show. */
export type UpdatingScreenProps = Readonly<{ view: ShownUpdateView }>;

/** The head of the card: the spinner or tick, the title and the sub-line. */
export type UpdatingHeadProps = Readonly<{ screen: Screen }>;

/** The list of the card's steps. */
export type StepListProps = Readonly<{ steps: readonly Step[] }>;

/** One step of the card. */
export type StepRowProps = Readonly<{ step: Step }>;
