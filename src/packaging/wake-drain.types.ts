/** The live sessions of a drain roster, as sessions.json lists them, with their spare marks. */
export type SpareRoster = { live: { name: string; spare?: boolean }[] };

/** A routing answer that refused the order, with the reason it gives. */
export type RefusedRoute = { refusal: string };
