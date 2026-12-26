
/** What a failed herdr probe leaves on its error: its stderr, exit status and code, each when it is set. */
export type FailedProbe = { stderr?: unknown; status?: unknown; code?: unknown };

/** The options of reading a herdr answer: whether a failure's stderr is echoed to the terminal, and whether the call is a prompt its sender sends again if herdr refuses it. */
export type HerdrAnswerOptions = { echo?: boolean; resent?: boolean };

/** The fields a failed program run adds to its error: the exit status, stdout and stderr. */
export type ProgramFailureFields = { status: number | null; stdout: string; stderr?: string; };
