import type { ProjectFileReader } from "./public-claim/claim-fixture.types.ts";

/** What `unsourcedFigures` checks a claim block against: its file, its text, the gate output and a reader of project files. */
export type UnsourcedFiguresOptions = {
  file: string;
  block: string;
  gates: string;
  read?: ProjectFileReader;
};
