// @ts-check
/** What a command says of a setting of the host file it ignores (HEY-399): one line on stderr for each, once per process. Stdout does not change, since some commands print JSON there. */
import { toolVersionAt } from "../../lib/versions/version-folder-name.ts";
import { TOOL_CHECKOUT } from "../../plugins/registry.ts";
import type { IgnoringVersionReader, SayUnknown, SettingLineWriter } from "./unknown-setting-notice.types.ts";

/**
 * A sayer with its own memory of what it has said.
 * @param write where a line goes
 * @param version the version that ignores the settings
 */
export function unknownSettingSayer(write: SettingLineWriter = (line) => void process.stderr.write(line), version: IgnoringVersionReader = () => toolVersionAt(TOOL_CHECKOUT.replace(/\/+$/, ""))): SayUnknown {
  const said = new Set<string>();
  const sayOnce = (name: string): void => {
    if (said.has(name)) return;
    said.add(name);
    write(`atomaut: \`${name}\` in the host file is not a setting ${version() ?? "this version"} knows, so it is ignored\n`);
  };
  return (names) => {
    for (const name of names) sayOnce(name);
  };
}

/** The process's sayer: whichever reader meets a setting first says it. */
export const sayUnknownSettings: SayUnknown = unknownSettingSayer();
