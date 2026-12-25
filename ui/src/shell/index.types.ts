import type { Page } from "./routes.types.ts";

/** The props of a part of the shell that is drawn for one page: the page shown. */
export type PageProps = Readonly<{ page: Page }>;

/** The props of a choice button of a list of projects or goals: its name, its count, whether it is the one shown, and what pressing it does. */
export type ChoiceButtonProps = Readonly<{ label: string; count: number | null; pressed: boolean; onPress: () => void }>;
