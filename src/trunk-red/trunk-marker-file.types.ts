/** What a source's marker file holds: `present` once its runs read answered 200 (the workflow exists), `absent` once it answered 404, and when. */
export type WorkflowMarker = { state: "present" | "absent", at: number };

/** Where the line about a marker that was not written goes. */
export type MarkerReport = (line: string) => void;
