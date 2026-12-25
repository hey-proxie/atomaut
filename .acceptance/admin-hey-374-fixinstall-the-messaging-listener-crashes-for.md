On a host file that declares nothing (`schema`, `home`, `clones`), `messaging:listen` and `messaging:watch` say OFF and exit 0 instead of refusing as they load, the watchdog, instance and ui refuse in one line, the update and `onboard` unload the listener where no messaging is set, `atomaut plugin` starts and stops it, and the update and `doctor` name a service that restarted more than 10 times in an hour (HEY-374).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/messaging/bare-host.test.ts src/install/listener-upkeep.test.ts src/plugins/cli-listener.test.ts src/install/restart-watch/restart-watch.test.ts src/install/restart-watch/restart-watch.e2e.test.ts src/ticket-mode/watchdog.test.ts src/messaging/ticket-host-messaging.test.ts
bash -c 'set -eu; dir="$(mktemp -d)"; trap "rm -rf \"${dir:?}\"" EXIT; mkdir -p "$dir/.atomaut"; printf "{\"schema\":1,\"home\":\"%s\",\"clones\":{}}\n" "$dir" > "$dir/.atomaut/host.json"; for cmd in messaging:listen messaging:watch ticket:watchdog "ticket:serve --no-open" "ticket:ui --no-open"; do env -i PATH="$PATH" HOME="$dir" ATOMAUT_HOST="$dir/.atomaut/host.json" ATOMAUT_REFUSED_EXIT=0 timeout 60 node src/bin.ts $cmd > "$dir/out" 2>&1 || { echo "$cmd failed"; cat "$dir/out"; exit 1; }; if grep "^    at " "$dir/out"; then echo "$cmd printed a stack trace"; exit 1; fi; echo "$cmd: exit 0, no stack trace"; done'
```

Keep `clones` empty above: with a clone in it, `ticket:serve` starts a real board.

Consumer-declaration: none -- no host file key or contract changes.
