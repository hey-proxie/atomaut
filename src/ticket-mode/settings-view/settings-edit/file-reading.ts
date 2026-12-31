// @ts-check
/** A save's reading of the files: which file is changed, its parsed object, the readers' verdict on a text, and the refusal a save throws. A secret's contents are never read. */
import { isObject } from "../json-value.ts";
import type { EditFile, EditOptions, FileSystem, Located } from "../settings-edit.types.ts";
import { projectPathOf } from "../settings-read.ts";
import { hostLevelRefusal, projectRefusal, ticketsRefusal } from "../settings-verdict.ts";
import type { Json } from "../settings-verdict.types.ts";
import type { VerdictRequest } from "./file-reading.types.ts";

/** Thrown for a change the readers, the schema or the file's state refuses. Its message is the one the page shows. */
export class SettingsEditRefusalError extends Error {
  override name = "SettingsEditRefusalError";
}

/**
 * The file to change, resolved to its real path, and its text. The host file is read for a project too: it says whether there is a project.
 * @param options the file locations and the file operations
 * @param file the file to locate
 * @param fs the file operations to read with
 */
export async function locate(options: EditOptions, file: EditFile, fs: FileSystem): Promise<Located> {
  const hostPath = fs.realpath(options.hostPath);
  const hostText = fs.readFile(hostPath);
  if (file === "host.json") return { path: hostPath, text: hostText };
  const projectPath = await projectPathOf(options, objectOfText(hostText, options.hostPath));
  if (projectPath === null) throw new SettingsEditRefusalError("this machine declares no project, so there is no project.json to change");
  const path = fs.realpath(projectPath);
  return { path, text: fs.readFile(path) };
}

/**
 * The parsed object of a file's text, or the refusal that it is not one.
 * @param text the file's text
 * @param what the file's name, for the refusal
 */
export function objectOfText(text: string, what: string): Json {
  const parsed = parsedText(text, what);
  if (!isObject(parsed)) throw new SettingsEditRefusalError(`${what} is not a JSON object`);
  return parsed;
}

function parsedText(text: string, what: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new SettingsEditRefusalError(`${what} is not valid JSON`);
  }
}

/**
 * The readers' verdict on a file's text, as the page shows it: null when they accept it. The messaging key (the project's `messaging`, or a ticket-only host's `tickets.messaging`, HEY-102) is judged only for `atomaut plugin`,
 * which writes it: the page never touched it, and a key it left alone does not refuse its other saves.
 * @param request the file the text is for, the text as it would be written, the file's path, the host file's path, and the check for the messaging key, which returns the refusal or null when it accepts the text
 */
export async function verdictOf(request: VerdictRequest): Promise<string | null> {
  const { file, text, path, hostPath, judge = async () => null } = request;
  if (file === "project.json") return (await projectRefusal(text, path)) ?? judge(text, path);
  const host = objectOfText(text, hostPath);
  return (await hostLevelRefusal(text, hostPath, host)) ?? ticketsRefusal(host) ?? judge(text, path);
}
