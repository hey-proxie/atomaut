/** What a person can do to a run from the board: a verb the board sends to one queued run, `POST /api/queue/<key>/<verb>`. */
export type RunAction = "remove" | "stop" | "retry" | "close" | "approve" | "respond" | "talk" | "dismiss" | "apply-edit" | "discard-edit" | "start-anyway";
