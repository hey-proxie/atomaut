/**
 * Where the program a command runs stands, past its wrappers and their options (HEY-332): an option that takes no value leaves the next word to be the program.
 */
import assert from "node:assert/strict";
import { testEach } from "../../lib/test-each.ts";
import { programAt } from "./shell-handoffs.ts";
import { writtenBy } from "./unread-commands.ts";

const program = (command: string): string | undefined => {
  const words = command.split(" ");
  return words[programAt(words)];
};

const runs = (expected: string, commands: readonly string[]) => commands.map((command) => ({ name: command, command, expected }));

testEach("the program behind a wrapper's flag that takes no value is found", runs("rm", [
  "xargs -r rm", "xargs -0 -r rm -f", "xargs --no-run-if-empty rm", "sudo -n rm -f x", "sudo -E rm x", "sudo -- rm x", "doas -n rm x",
  "env -i rm x", "timeout --foreground 10 rm x", "nohup sudo -n rm x", "setsid -w rm x", "command -p rm x", "flock -n /tmp/l rm x",
]), ({ command, expected }) => assert.equal(program(command), expected));

testEach("a wrapper option's value is not taken for the program", runs("rm", [
  "sudo -u root rm x", "sudo -nu root rm x", "sudo -uroot rm x", "sudo --user root rm x", "sudo --user=root rm x", "env -u HOME rm x",
  "nice -n 10 rm x", "ionice -c 3 rm x", "ionice -c3 rm x", "timeout -s KILL 10 rm x", "timeout -k 5 10 rm x", "xargs -n 1 -P 4 rm",
  "xargs -I {} rm {}", "stdbuf -o L rm x", "exec -a name rm x", "flock /tmp/l rm x", "flock -w 5 /tmp/l rm x", "sudo -n env -u A rm x",
]), ({ command, expected }) => assert.equal(program(command), expected));

testEach("a write behind a wrapper's flag is seen", [{ name: "sudo -n cp", words: ["sudo", "-n", "cp", "a", "b"] }], ({ words }) =>
  assert.deepEqual(writtenBy({ words, writes: [] } as unknown as Parameters<typeof writtenBy>[0]), ["a", "b"]));
