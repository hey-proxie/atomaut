/** A refusal of a plugin command, and how one is thrown. */

/** A command the plugin CLI refuses, with the sentence that says why and what to do. */
export class PluginCommandRefusalError extends Error {
  override name = "PluginCommandRefusalError";
}

export const refuse = (message: string): never => {
  throw new PluginCommandRefusalError(message);
};
