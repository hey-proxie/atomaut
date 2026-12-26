/**
 * Test support: the `gh` config directory the two `gh-identity-declared` test files lay on disk.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * A config directory on disk, with a real `hosts.yml` -- `declaredGhAccount`'s default `read` reads real
 * files. `directory` IS the config directory itself: for an explicit `GH_CONFIG_DIR` and for the human fallback
 * (`join(home, ".config/gh")`), that value is what `declaredGhAccount` reads directly.
 * @param directory the config directory to create
 * @param login the account the hosts.yml names
 */
export function configDirectory(directory: string, login: string): string {
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, "hosts.yml"), hostsYaml(login));
  return directory;
}

/**
 * A `hosts.yml` shaped exactly like `gh auth login` writes one, with an obviously-fake token.
 * @param login the account name the file names
 */
export function hostsYaml(login: string): string {
  return [
    "github.com:",
    "    users:",
    `        ${login}:`,
    "            oauth_token: FAKE_TOKEN_FOR_TEST_DO_NOT_USE_AS_A_CREDENTIAL",
    "    git_protocol: https",
    "    oauth_token: FAKE_TOKEN_FOR_TEST_DO_NOT_USE_AS_A_CREDENTIAL",
    `    user: ${login}`,
    "",
  ].join("\n");
}
