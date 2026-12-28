/** What a test does to the set-aside folder at `directory`, under the host at `home`, between two batches */
export type Between = (directory: string, home: string) => void;

/** An environment variable and the value a test gives it */
export type Variable = Readonly<{ name: string; value: string }>;
