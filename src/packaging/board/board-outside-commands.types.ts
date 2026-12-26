/** The switches one command runs under: the `outside.board` value, the GitHub event name (none outside Actions), and whether today's comment and Discussion already exist. */
export type CommandSwitches = { flag: boolean; event: string | undefined; posted: boolean; edition: boolean };

/** What GitHub holds for today's edition: whether its comment is posted on the issue, and whether its Discussion exists. */
export type TodaysPosting = { posted: boolean; edition: boolean };
