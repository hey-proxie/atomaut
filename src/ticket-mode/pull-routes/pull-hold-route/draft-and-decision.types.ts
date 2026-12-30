/** The change of draft state a route asks the code host for. */
export type DraftChange = () => Promise<boolean>;
