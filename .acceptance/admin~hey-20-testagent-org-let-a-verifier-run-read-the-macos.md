HEY-20: `agent-org herdr-move:transcript <dir>` runs the real `agent-org start herdr --move` three times on a stand-in Mac (launchctl, herdr and `ps` answer from memory; nothing is spawned) and writes what each prints into `<dir>`: `herdr-move-macos.txt` (steps 1 to 4, then the result line), `herdr-move-macos-server-never-answers.txt` (steps 1 to 3, then step 4's refusal naming the unit's log and `agent-org start herdr`) and `herdr-move-macos-start-never-settles.txt` (steps 1 and 2, then step 3's time-out message). It prints the three paths, success first, and changes nothing on the host.

The stand-in moves out of `herdr-move.test.ts` into the shipped `herdr-move-mac.ts`, and `MoveDeps` gets an optional `start`, which defaults to `startService("herdr", services)`.

The block runs typecheck and lint, then the command's tests (its three transcripts, the child process with spies for launchctl, systemctl, herdr and tailscale on PATH, a move that does not end within its bound, the arguments, the hook), the move's own tests over the moved stand-in, and the command table's test. Last it runs the command and prints the success transcript.

On the base there is no `herdr-move:transcript` and no `start` seam, so the new tests do not load. The move's own assertions pass there too: they are unchanged.

Acceptance:
```bash
npm run typecheck && npm run lint
node --import ./src/test-host-setup.ts --test src/install/herdr-move-transcript.test.ts src/install/herdr-move.test.ts src/packaging/bin-commands.test.ts
node src/bin.ts herdr-move:transcript node_modules/.cache/herdr-move-transcript
cat node_modules/.cache/herdr-move-transcript/herdr-move-macos.txt
```
