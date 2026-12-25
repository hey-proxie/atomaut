/** The unit files a test puts in a host directory: `installed` is the unit as installed, `shipped` what the project ships, and `dropIns` the files in `<unit>.d/`. */
export type HostDirectoryInput = { installed?: string; shipped?: string; dropIns?: Record<string, string> };
