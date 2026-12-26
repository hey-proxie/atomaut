/** One requirement a test file declares that this job cannot satisfy, with every file that declares it. */
export type UnmetRequirement = { requirement: string; files: string[]; };
