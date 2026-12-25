/** One environment variable as it was before a test case changed it: undefined when it was not set. */
export type SavedVariable = { name: string; value: string | undefined };

/** The test case that runs while the environment holds the variables it was given. */
export type TestBody = () => void;
