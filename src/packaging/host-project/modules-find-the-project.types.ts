/** The scratch project a test runs in, and the host file that names it as the primary checkout. */
export type ScratchProject = { checkout: string; hostFile: string };

/** One project entry of the ambient host file, identified by its id. */
export type ProjectIdentity = { id: string };
