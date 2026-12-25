/** A test step that runs asynchronously and resolves when it is done. */
export type AsyncStep = () => Promise<void>;
