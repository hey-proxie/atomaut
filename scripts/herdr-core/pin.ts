import { HC_VERSION } from "../../src/ticket-mode/terminals/core/client/protocol.ts";

/**
 * The one Herdr Core (`hc`) atomaut's trials run: its version, the sha256 of each Linux archive and where they are.
 *
 * The sums are written here, never read from the release's manifest at run time: a manifest that changed its mind would then check
 * nothing. `install.sh` and `hc update` are never run.
 */
export { HC_VERSION } from "../../src/ticket-mode/terminals/core/client/protocol.ts";

/** The archive's sha256 by target, as the release's manifest gave them on 1 January 2027. */
export const HC_SHA256: Readonly<Record<string, string>> = {
  "linux-x86_64": "c2779a183d8dae5183e08a3492b7fcb24e95d5da26386428365a884a9c02066d",
  "linux-aarch64": "7ea2d4a3ed1d5b8b93331f72666aabf6e219dc73c1791a84ab4ff4a6ef93483d",
};

/** The release's name for the build of `platform` and `arch`; anything but Linux on x64 or arm64 is refused. */
export function hcTarget(platform: string, arch: string): string {
  const machine = { x64: "x86_64", arm64: "aarch64" }[arch];
  if (platform !== "linux" || machine === undefined) throw new Error(`hc is checked on Linux x64 and arm64 only, not ${platform} ${arch}`);
  return `linux-${machine}`;
}

export function hcArchiveUrl(target: string): string {
  return `https://releases.herdr.dev/core/${HC_VERSION}/herdr-core-${target}.tar.gz`;
}
