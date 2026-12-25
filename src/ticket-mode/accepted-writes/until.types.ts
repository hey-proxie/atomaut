/** A condition a test waits for: true, or a promise of true, once it holds. */
export type Condition = () => boolean | Promise<boolean>;
