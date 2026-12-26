import type { ReactNode } from "react";

/** The props of the boards' empty panel: its heading, sentence, and the page's actions. */
export type EmptyStateProps = Readonly<{ title: string; text: string; actions?: ReactNode }>;
