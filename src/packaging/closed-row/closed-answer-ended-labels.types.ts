/** A closed row as the world holds it: the labels it carries are the `answer:` ones the read finds it by. */
export type ClosedRow = { number: number; title: string; state: string; labels: string[] };

/** One closed read the fake code host was asked: its kind and the labels it was asked for. */
export type AskedRead = { kind: "issues" | "pullRequests"; names: string[] };

/** A row the closed answer read returns, named by its number. */
export type NumberedRow = { number: number };
