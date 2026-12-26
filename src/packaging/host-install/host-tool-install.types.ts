/** A call a test expects to refuse; the refusal it throws is what the test inspects. */
export type RefusableCall = () => unknown;

/** The widgets and gadgets checkouts and the tool folder that one test declares under a temporary root. */
export type ProjectDirectories = { widgets: string; gadgets: string; tool: string };

/** The test body that `withProjects` runs, given the two checkouts and the tool folder. */
export type ProjectsBody<T> = (directories: ProjectDirectories) => T;
