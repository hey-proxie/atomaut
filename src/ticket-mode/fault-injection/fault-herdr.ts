// @ts-check
/** Changes nothing of `fakeHerdr` but the kill and the restart: what it lists, opens and closes is the herdr every pool test drives. */
import { fakeHerdr } from "../herdr-events/fake-herdr.ts";
import { RestartReads } from "../pool-resume/restart-reading.types.ts";

/** What a restored Claude shows at its prompt: the interruption, then the empty prompt. */
export const INTERRUPTED_SCREEN = "⎿  Interrupted · What should Claude do instead?\n\n> ";

/** What herdr prints when its server is gone. */
export const SERVER_GONE = "the herdr server is not running";

/**
 * A killed herdr's refusal, as `execFile` rejects it: the command on the first line, then what herdr printed. PURE.
 * Both the synchronous and the asynchronous herdr reject a call this way.
 * @param args the herdr arguments of the refused call
 */
export const herdrGone = (args: readonly string[]): Error => Object.assign(new Error(`Command failed: herdr ${args.join(" ")}\n${SERVER_GONE}\n`), { stderr: `${SERVER_GONE}\n` });

/**
 * The pane a herdr `agent prompt <pane> <text>` call prompts, or undefined for any other call. PURE.
 * @param args the arguments of one herdr call
 */
const promptedPane = (args: readonly string[]): string | undefined => {
  const at = args.indexOf("agent");
  return at !== -1 && args[at + 1] === "prompt" ? args[at + 2] : undefined;
};

/**
 * A herdr a scenario can kill and restart, over `fakeHerdr`'s workspaces, statuses and screens.
 * A restored worker carries on only when the board prompted its pane, as a real one does, so every prompt is kept by pane.
 * The board reads herdr's start time to tell a restart, so that time moves on each restart.
 */
export function faultyHerdr() {
  const { status, base, state, prompts } = herdrWorldOf();
  const run = (args: string[]): string => runWhileUp(args, { state, prompts, base });
  const kill = (): void => { state.down = true; };
  const restart = (panes: ReadonlyMap<string, string>): void => {
    state.down = false;
    state.starts += 1;
    restoreScreens({ base, status }, panes);
  };
  const restartReads: RestartReads = { bootId: () => "fixture-boot", herdrStart: () => String(state.starts) };
  return { run, status, screens: base.screens, envs: base.envs, calls: base.calls, prompts, kill, restart, restartReads, isDown: () => state.down };
}

function herdrWorldOf() {
  const status = new Map<string, string>();
  const base = fakeHerdr(status);
  const state = { down: false, starts: 1 };
  const prompts = new Map<string, string[]>();
  return { status, base, state, prompts };
}

function runWhileUp(args: string[], { state, prompts, base }: Readonly<{ state: { down: boolean }; prompts: Map<string, string[]>; base: ReturnType<typeof fakeHerdr> }>): string {
  if (state.down) throw herdrGone(args);
  const pane = promptedPane(args);
  if (pane !== undefined) prompts.set(pane, [...(prompts.get(pane) ?? []), String(args[args.indexOf(pane) + 1] ?? "")]);
  return base.run(args);
}

function restoreScreens({ base, status }: Readonly<{ base: ReturnType<typeof fakeHerdr>; status: Map<string, string> }>, panes: ReadonlyMap<string, string>): void {
  base.restoreWithoutEnvironment();
  for (const [label, pane] of panes) {
    status.set(label, "idle");
    base.screens.set(pane, INTERRUPTED_SCREEN);
  }
}

export type FaultyHerdr = ReturnType<typeof faultyHerdr>;
