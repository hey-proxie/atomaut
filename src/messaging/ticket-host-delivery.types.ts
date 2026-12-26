/** A ticket-only host on disk: its folder, its host file and the `HOME` of the processes that run on it. */
export type TicketHost = { directory: string; hostPath: string; home: string };

/** What the forward script printed: the action the inbound took, the outcome of the forward and what was told back. */
export type ForwardedRun = { action: string; result: { outcome: string }; told: string[] };

/** A recording `herdr` on disk: its PATH directory, and the calls it was given, each as its argv. */
export type RecordingHerdr = { path: string; calls: () => string[][] };

/** What a forwarded spoken message gave, with the calls the herdr it ran against was given. */
export type ForwardedSpokenMessage = ForwardedRun & { calls: string[][] };
