import type { InstalledHerdr } from "./herdr-setup.types.ts";

/** Installs herdr and answers the path and version it landed at. */
export type InstallHerdr = () => Promise<InstalledHerdr>;
