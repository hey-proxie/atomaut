/** The version that `name`, a release directory's name or a target file's text, names: its platform suffix taken off. */
export const versionOfRelease = (name: string): string => name.replace(/-(?:x86_64|aarch64|arm64)[\w-]*$/, "");
