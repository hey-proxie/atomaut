// @ts-check
import { providersOfText } from "../ticket-mode/providers/providers.ts";
import { hostFileTextForRows, loadedCodeHost, PluginActivationRefusalError, registerRowsReadHelpers } from "./activation/code-host-slot.ts";
import type { CodeHostRows } from "./contracts/code-host-rows.types.ts";
import type { RowsRun } from "./contracts/code-host-rows/record-shapes.types.ts";
import { rowsReadHelpers } from "./handed-to-plugins/rows-light-helpers.ts";
import { defaultCatalog } from "./registry.ts";
import type { OperationCall, RowOperation } from "./rows.types.ts";

registerRowsReadHelpers(rowsReadHelpers);


/**
 * {@link delegate} for several operations at once: the object a file destructures its exports from.
 * @param names the operations to delegate, by name
 */
export function delegates<Name extends RowOperation>(...names: readonly Name[]): Pick<CodeHostRows, Name> {
  return Object.fromEntries(names.map((name) => [name, delegate(name)])) as Pick<CodeHostRows, Name>;
}

/**
 * A delegate to the operation `name` of the code host's rows: a function that asks for the rows when it is CALLED, not when it is made, and calls the operation with the arguments it is given. It is what
 * a file of `src/ticket-port/` exports for each operation that moved into the plugin, so a caller's import did not change. The modules of the delegates' graph import nothing of row mode, so a delegate is
 * made before any caller of it runs.
 */
export function delegate<Name extends RowOperation>(name: Name): CodeHostRows[Name] {
  const call = (...commandArguments: unknown[]): unknown => {
    const operations = rows();
    return (operations[name] as OperationCall).apply(operations, commandArguments);
  };
  return call as CodeHostRows[Name];
}

/**
 * The code host's row operations. REFUSES by name when the code host implements none.
 * A code host without `rows` serves ticket mode only, so a row-mode program that reaches for one is refused.
 */
export function rows(): CodeHostRows {
  const host = loadedCodeHost();
  if (host.rows === undefined) throw new PluginActivationRefusalError(`row mode needs a code host that implements rows: ${codeHostNamed()} does not`);
  return host.rows;
}

/** The code host block's plugin, as the host file names it: for the refusal's words. */
function codeHostNamed(): string {
  return providersOfText(hostFileTextForRows(process.env), defaultCatalog()).blocks.codeHost.provider;
}

/**
 * {@link runOrOwn}, its answers trimmed: the runner the verdicts that `arm-pr` and the sweep call are handed.
 * @param run the runner to ask, or none for the code host's own
 */
export function trimmedRunOrOwn(run?: RowsRun): RowsRun {
  const given = runOrOwn(run);
  return (commandArguments) => given(commandArguments).trim();
}

/**
 * `run`, or the code host's own runner when the caller hands none. For a moved caller that passes a runner on to a verdict that has not moved yet and so needs one (`authorshipVerdict`, `crossRepositoryRedVerdict`,
 * `deliberateRefusalVerdict`): the code host's `ownRun` is TRANSITIONAL, and goes with the last of them (A11-160). It asks the code host when it is CALLED, not when it is made.
 */
export function runOrOwn(run?: RowsRun): RowsRun {
  return run ?? ((commandArguments) => rows().ownRun(commandArguments));
}
