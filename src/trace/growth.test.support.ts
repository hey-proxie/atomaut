/** Test support: what `growth.test.ts` and its end-to-end file both use. */

/** Test support: what `growth.test.ts` and its end-to-end file both use. */


/** The fixtures' clock. */
export const T0 = Date.parse("2026-10-05T00:00:00Z");
export const stamp = (n: number) => new Date(T0 + n * 1000).toISOString();
export const lines = (records: any[]) => `${records.map((record: any) => JSON.stringify(record)).join("\n")}\n`;

export const order = (n: number, session = "worker-9") => ({ type: "user", timestamp: stamp(n), message: { role: "user", content: `<pasted_content id="a">You are \`${session}\`. Row #9.</pasted_content id="a">` } });
export const results = (n: number, { sidechain = false }: { sidechain?: boolean } = {}) => ({ type: "user", timestamp: stamp(n), isSidechain: sidechain, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: "ok" }] } });

/**
 * The by-command fixture `SHELL` is built from these. Every request's writer is a Bash call with a command of its own, so request k is blamed on the command of request k-2.
 * Cache reads rise by 10 each request, so each request's growth is 10.
 * A quoted `|` or `;` does not end a Bash command.
 */
export const COMMANDS = ["git status", "gh issue view 12 --json title", "gh pr list --state open", "grep -rn foo src | head -20", "cd /tmp/x && git log -3", "S=/tmp/y; sed -n '1,5p' f", "echo \"unclosed", "git status", "git diff", "ls", "ls"];

/** One message's fields, as `message` takes them. */
export type Spec = { id: string; read: number; tools?: string[]; commands?: string[]; output?: number; sidechain?: boolean; blocks?: number };
/**
 * One API message; `blocks` > 1 writes it once per content block, as the harness does. `usage.cache_read_input_tokens` is what the fixture is about.
 * @param second the second the message is written at
 * @param spec the message's fields
 * @param spec.id the API message id
 * @param spec.read the cache reads its usage reports
 * @param spec.tools the names of the tools it calls, in order
 * @param spec.commands the command of each Bash call, by position
 * @param spec.output the output tokens its usage reports
 * @param spec.sidechain whether it belongs to a subagent's thread
 * @param spec.blocks how many content blocks it is written as
 */
export const message = (second: number, { id, read, tools = [], commands = [] as string[], output = 5, sidechain = false, blocks = 1 }: Spec) => Array.from({ length: blocks }, (_, block) => ({
  type: "assistant", timestamp: stamp(second + block / 10), isSidechain: sidechain,
  message: {
    id, model: "claude-sonnet-5-5", role: "assistant",
    content: [...tools.map((name, i) => ({ type: "tool_use", id: `u-${id}-${name}-${i}`, name, input: name === "Bash" && commands[i] !== undefined ? { command: commands[i] } : {} })), ...(tools.length === 0 ? [{ type: "text", text: "done" }] : [])],
    usage: { input_tokens: 2, output_tokens: output, cache_read_input_tokens: read, cache_creation_input_tokens: 1000 },
  },
}));
/**
 * A message and the result of its tool calls, which is what separates two requests in an ordinary run.
 * @param n the second the message is written at
 * @param spec the message's fields, as `message` takes them
 * @param spec.id the API message id
 * @param spec.read the cache reads its usage reports
 * @param spec.tools the names of the tools it calls, in order
 to a subagent's thread
 * @param spec.commands the command of each Bash call, by position
 * @param spec.output the output tokens its usage reports
 * @param spec.blocks how many content blocks it is written as
 */
export const step = (n: number, spec: Spec) => [...message(n, spec), ...(spec.tools?.length ? [results(n + 0.5, { sidechain: spec.sidechain })] : [])];
export const SHELL = lines([
  order(0),
  ...COMMANDS.flatMap((command, i) => step(i + 1, { id: `b${i}`, read: i * 10, tools: ["Bash"], commands: [command] })),
  ...step(COMMANDS.length + 1, { id: "tail0", read: COMMANDS.length * 10 }),
  ...step(COMMANDS.length + 2, { id: "tail1", read: COMMANDS.length * 10 + 10 }),
]);
