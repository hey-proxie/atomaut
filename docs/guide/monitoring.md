# Monitoring: what failed, how often, on which host

A ready-made, self-hosted stack that reads each host's journal and shows the failed units, the repeated errors and each host's load, memory and disk on one dashboard, and what holds the work back on another. Its alerts can be items of the board, and agents read the same list with `atomaut errors` and the lines and figures behind it with [`atomaut monitoring`](#read-the-lines-and-figures). Nothing leaves your machines. It is optional: atomaut works the same without it ([why it is outside the board](../adr/0027-failures-are-counted-outside-the-board.md)).

| Part | Runs on | Does | Memory limit |
| --- | --- | --- | --- |
| Vector 0.64.0 (MPL-2.0), `monitoring-vector.service` | every host | ships the journal, load, processor time, memory, pressure, drives, temperature, the boot time and its own memory | 128 MB, or 256 MB on a host that receives |
| VictoriaLogs v1.56.0 (Apache-2.0), in Docker | the store | keeps the lines 30 days, at most 15 GiB | 512 MB |
| VictoriaMetrics v1.159.0 (Apache-2.0), in Docker | the store | keeps the numbers 30 days | 512 MB |
| Grafana 13.4.1 (AGPL-3.0), in Docker | the store | the dashboard | 512 MB |

The images are used unmodified, pinned by digest. Grafana also downloads the VictoriaLogs data source 0.36.1 (Apache-2.0) from grafana.com when it first starts; its usage reporting and update checks are off.

VictoriaLogs runs two queries at a time, with four readers each, and a third waits its turn. It does not count all the memory a query takes: given more memory and no such limit, it was killed by ten `atomaut errors` at once. Change its memory (`-memory.allowedBytes` and the container's limit) and these two flags together, in [`compose.yaml`](../../host/monitoring/compose.yaml), and run `src/monitoring/log-store-memory.host.test.ts` as that file says.

The collector of a store with a tunnel takes each post of a shipper apart in memory, so its limit is the larger one. On 2026-12-28 it was killed at 128 MB: it stood at 111 to 127 MB, level over 75 minutes, and one shipper wrote 9,687 lines (3.5 MB) in ten seconds, which raised it by about 30 MB when they were replayed. So a collector now posts at most 1,000 lines at a time, and the receiving one passes them on as soon as it holds 1,000, or after a second. In trials with two Vectors the same burst then peaked at 118 MB where it had peaked at 138, and three times the burst at 135 MB where it had peaked at 207. `src/monitoring/collector-restart.host.test.ts` holds the bound, and that no line is lost when the receiving collector is killed or stopped.

**The store** is one host with Docker Compose and disk to spare. **A shipper** is any other host. Every port listens on 127.0.0.1 only: Grafana 3300, VictoriaLogs 9428, VictoriaMetrics 8428. A shipper's lines travel through an SSH tunnel that the store opens to the shipper's own loopback, so nothing is sent in the clear and the store needs no open port. The tunnel ends at a write-only port of the store's Vector for the lines (9429) and at the [read door](#the-read-door) for the numbers, which passes them on to Vector (8429): a shipper can add lines and numbers, can read what the door answers, and can change or delete nothing. VictoriaLogs and VictoriaMetrics themselves ask for no sign-in, so any user of the store host can read them.

## Install

Each host needs `node` 24, an installed atomaut that has these files, and a user who can read the whole journal (the `adm` or `systemd-journal` group) and keeps user services running after logout (`loginctl enable-linger`). The store also needs Docker with Compose.

Ports 9428 and 8428 must be free on the shipper, and 9429 and 8429 on the store. The installer checks the journal access and the tunnel's login before it installs anything, and fails if a service does not stay up.

Three steps join a shipper to the store. Here the store is `ai-server` and the shipper `agents`, at the address your router gave it.

1. On the store:

   ```bash
   node ~/.atomaut/tool/current/src/monitoring/install.ts --role=store --tunnel-to=<user>@<address>
   ```

   It makes the tunnel's key, a file `monitoring-tunnel_ed25519` in this user's `.ssh` folder, if there is none. With no host key of the shipper to pin, or no way in yet, it prints step 2's command with the public key in it and stops.

2. On the shipper, run the printed command:

   ```bash
   node ~/.atomaut/tool/current/src/monitoring/install.ts --role=shipper --tunnel-key="ssh-ed25519 AAAA..."
   ```

   It prints one line for `~/.ssh/authorized_keys`, which you paste there, in place of any line that holds the same key (sshd takes the first). The line lets the key open the two ports and run one script, `release-tunnel.sh`, from the addresses of its `from=`: the one the old line had, else the shipper's own /24 network. A `from=` that names the store's one address stops the tunnel when that address changes. It cannot open a connection from the shipper to a port or a Unix socket there. It can still create a Unix socket of its own on the shipper until you [stop that in `sshd`](#stop-the-key-from-creating-unix-sockets). It also prints step 3's command, with the shipper's own host key.

3. On the store, run that command:

   ```bash
   node ~/.atomaut/tool/current/src/monitoring/install.ts --role=store --tunnel-to=<user>@<address> --host-key="ssh-ed25519 AAAA..."
   ```

A store that already has a `Host` entry and a pinned key in `known_hosts` for the shipper needs no `--host-key`, and `--tunnel-to=agents` works as it did. The installer never edits `~/.ssh/config` or `authorized_keys`, and it never pins a key it has only scanned.

## The read door

Workers on a shipper may read the store's logs and figures, and nothing else of its host. VictoriaLogs and VictoriaMetrics ask for no sign-in and serve reading, writing and deleting on one port, so the tunnel does not reach them: its metrics forward (the shipper's 127.0.0.1:8428) ends at `monitoring-door.service`, a program of the tool's own that listens on the Unix socket `read-door.sock` in `~/.local/share/atomaut-monitoring` (mode 600) and on no port ([why](../adr/0046-another-host-reads-the-store-through-a-door-of-our-own.md)). It needs no new key, port or token. Anything that can reach the shipper's loopback can ask it, so the door itself is the boundary.

It passes `POST /api/v1/write` on to Vector's 8429 and answers these, by `GET`. Any other path is a 404 and any other method a 405, and neither is passed on.

| Path | Answers | Parameters |
| --- | --- | --- |
| `/read/v1` | the probe, `{ "door": 1 }`, which asks no store | |
| `/read/v1/errors` | the failed units and repeated errors, as `atomaut errors` asks them | `host`, `unit`, `since`, `until` |
| `/read/v1/lines` | log lines, oldest first | `host`, `unit`, `level` (`info`, `warn`, `error`), `match` (literal text), `since`, `until`, `limit` |
| `/read/v1/figures` | series of a MetricsQL expression | `query`, `since`, `until`, `step` (seconds) |

`since` and `until` are milliseconds since the epoch, and the window is the last hour without them. Log lines are asked by these fields and never by raw LogsQL. An expression may use no label function (`label_replace`, `label_join` and the others) and no backslash outside a quoted string. Both could cut a secret into pieces that no pattern knows.

Every limit that cuts an answer is said in its `cut`:

| What | Limit |
| --- | --- |
| Window | at most 30 days back |
| Log lines | 100 by default, at most 500, the newest kept |
| One field | 1,000 characters |
| Figures | 50 series of 200 points; a smaller step is raised to fit, and `step` says the one used |
| One answer | 256 KB, whole rows only |
| A store's answer | read to 8 MB, its whole rows kept |
| One store query | 10 s |
| Reads at once | 2; a third waits 3 s and then gets a 503 |

Every answer passes [the secret patterns](#secrets) again before it leaves the host. A row with a match is left out whole. `errors`, and `lines` without `match`, count those rows in `hidden`. A search by `match` and a figures expression can ask about a label or a text, so they answer the same whether something hidden fits or nothing does: there is no `hidden`, a hidden row takes no place under a limit and causes no `cut`, and the door's log line says no count either. For figures, the door lists the store's labels first and keeps every series with a secret one out of what the expression reads, so that a count or a sum cannot tell. Else a secret could be read one character at a time. The time an answer takes can still differ. Of a key block that was logged as one entry for each line, a short last line without padding looks like any word, and can pass.

**The floor.** The first install of the door writes the time to `read-door.since`, and `errors` and `lines` start no earlier: lines stored before may hold a saved secret that no pattern knows. Updates never move it, and `--uninstall` removes it. With the file missing both reads answer 503. Figures have no floor.

`atomaut update` installs the door on a store that has `monitoring-tunnel.service`, and restarts it on each release. The tunnel's script is replaced and the tunnel restarted only once the door answers; a door or tunnel that does not stay up is undone and the update says `COULD NOT INSTALL the read door`. The door logs one line for each read, with the window, the rows and what was cut or hidden, and never the text looked for, the expression or a row. It has 192 MB.

The tunnel ends clean when it is stopped on purpose, as each update does: `tunnel.sh` exits 0 on SIGTERM, though ssh itself ends with 255. A tunnel that ends by itself keeps ssh's status, so systemd still records it as failed. The first update that brings this script stops the old one, which logs that failure once more.

To take the access away: `systemctl --user disable --now monitoring-door.service && systemctl --user restart monitoring-tunnel.service`. An update leaves a disabled door disabled.

## Read the lines and figures

A board with `logs` asks its own stores. A board with `metrics` and no `logs`, as a shipper's is, asks the read door of the store's host at that address. Nobody sets anything new.

```bash
atomaut monitoring logs [--host=] [--unit=] [--level=info|warn|error] [--match=] [--since=1h] [--until=] [--limit=] [--json]
atomaut monitoring figures --query=<MetricsQL> [--since=1h] [--until=] [--step=<seconds>] [--json]
```

Exit 0: answered. Exit 1: an argument it does not take. Exit 3: it could not answer. The `monitoring` tool of `atomaut mcp` is the same read for the person's session. A run uses the command, and needs no address and no token. The limits and the secret check are [the door's](#the-read-door) on both hosts, and the store host's own board applies no floor, since whoever runs there can read its store as it is. A stored row whose texts hold more than 65,536 characters together is left out unread, and counted where hidden rows are counted: judging it would hold the board.

A host that is down is said within 5 seconds: before each read through the door the board asks its probe, with 2 seconds to answer, and gives the read 12. On such a board `atomaut errors` reads through the door too and lists every host. When the door cannot be read it answers from the host's own journal, and its first line says that the store could not be reached and why. Another host, or more than 24 hours back, is then an error.

At its first tracker refresh after each start, a board that reads through a door writes one line to its log: `monitoring: read the other host's store from <time> to <time>: … failed units, … error kinds, … error lines, … rows hidden, in … ms`, or one warning with the reason it could not.

**Checked on the two hosts, 2026-12-29.** The board on `agents`, on v0.507.0, read the hour from 22:42:02.512Z to 23:42:02.512Z through the door: 1 failed unit, 4 error kinds, **4 error lines**, 0 rows hidden. The store on `ai-server`, asked for the same window with the query of the dashboard's "Top 20 repeated errors" panel, held 4 kinds with **4 error lines**, and 4 is also the count of every `level=error` line in the window, so the panel's limit of 20 cut nothing. It held the same 1 failed unit. Nothing was hidden, so neither side had rows to leave out. The read took 28 ms on the board and 16 ms in the door. The door, restarted a minute before, held 52 MiB and had peaked at 59 MiB of its 192 MiB.

## Stop the key from creating Unix sockets

No option in `authorized_keys` stops a remote forward to a Unix socket path (`ssh -R /path/x.sock:...`), so the store's key can create a socket file as the shipper's user. Only the shipper's `sshd` settings stop that, and they are root's. The tunnel works without this step.

Run the check below first. If it already prints `allowstreamlocalforwarding no`, do nothing: the key is held, and the command would loosen that user to `local`, because a `Match` block overrides the setting for the whole host.

Step 2 prints the command last. Run it on the shipper as a user with `sudo`, with the shipper's user in place of `<user>`:

```bash
printf 'Match User <user>\n    AllowStreamLocalForwarding local\n' | sudo tee /etc/ssh/sshd_config.d/60-atomaut-monitoring.conf && sudo sshd -t && sudo systemctl reload ssh
```

Then this must print `allowstreamlocalforwarding local`:

```bash
sudo sshd -T -C user=<user>,host=localhost,addr=127.0.0.1 | grep -i allowstreamlocalforwarding
```

On Fedora and Arch the service is `sshd`, not `ssh`, here and when you undo it. Any other answer means that `/etc/ssh/sshd_config` does not include `sshd_config.d`, or that an earlier `Match` block for this user sets it: among the blocks that match, `sshd` keeps the first value. Sessions that are open keep what they had, so the tunnel is held from its next login.

The setting covers every SSH login of that user, not only the store's key: with no key of theirs can they forward a socket from the shipper any more (a forwarded `gpg-agent`, say). `ssh -A` has a setting of its own and still works, and so does their `ssh -L` to a socket on the shipper. To undo it:

```bash
sudo rm /etc/ssh/sshd_config.d/60-atomaut-monitoring.conf && sudo systemctl reload ssh
```

## When the shipper's address changes

Nobody has to do anything. The tunnel has SSH settings and a pinned host key of its own in `~/.local/share/atomaut-monitoring`, so it needs no `~/.ssh/config` entry once installed. Each time it starts it asks the last address that worked, then the one it was installed with, for that host key, and if neither has it, every address of the store's own /24 network (the interface of the default route; about 2 seconds). A shipper outside that network is not found. The old connection can go silent and still hold the two ports on the shipper, so the tunnel's next login ends it first (`release-tunnel.sh`, on the word `release` alone). Any other login with the tunnel's key is refused and leaves the tunnel up: to look at the shipper from the store, log in with another key. Lines and numbers arrive again within 5 minutes; in the test it took about 3.

A shipper whose key line still says `command="/bin/true"` gets a tunnel too, but its old connection is not ended: the tunnel then stays down until the shipper's sshd gives that connection up.

Wait about a minute after an install before you look for numbers: the first figures show that late.

The installer first says how many lines of the last 24 hours hold a secret, then installs. `--dry-run` says that and what it would do, and changes nothing. It copies what it runs into `~/.local/share/atomaut-monitoring`.

`atomaut update` brings the collector's rules up to date on a host that has `monitoring-vector.service` installed and where the update also installs atomaut's units (not a ticket-only host): where the release renders another `vector.yaml` (or `receive.yaml`, or `monitoring-vector.service`) than the installed one, the installed Vector validates the new yaml files, they take the old ones' place and the collector is restarted if it runs. A replaced file is kept as `<name>.bak` beside it. When the unit is replaced, systemd reads it again before the restart, and a memory limit set by hand with `systemctl --user set-property --runtime` is removed, since it would stay above the unit's own until the host restarts. A change made by hand in the unit's file itself is replaced too. A collector that does not stay up gets the old files back. A file Vector refuses changes nothing, and the update says `COULD NOT INSTALL the monitoring rules`. The same update replaces an installed `release-tunnel.sh` that is not the release's. On the store host it also brings the dashboards up to date (see [A project's dashboards](#a-projects-dashboards)). On the store host it also applies the release's `compose.yaml` where it is not the installed one and the store has containers, stopped ones too: Compose checks the new file and fetches missing images while the old containers run, then recreates only the containers whose settings changed. The volumes stay, an unchanged file starts nothing, and the replaced file is kept as `compose.yaml.bak`. A store that does not stay up on the new file gets the old one back, and the update says `COULD NOT INSTALL the store's settings`; that file is not tried again until a release ships another or you run the installer. On the store host it also brings all of `grafana/provisioning/` up to date (alert rules, data sources and dashboard providers): where a file there is not the release's, it is written and Grafana alone is restarted once, so the dashboards are away for some seconds (a stopped Grafana is started). A replaced file is kept in the store's folder, in `alerting.bak/`, `datasources.bak/` or `dashboards.bak/` after the folder it was in, so what you changed there by hand is not lost (beside it as `<name>.replaced` if you changed it while a restart was still owed), but it no longer applies. A file a release no longer ships stays until you run the installer. A Grafana that does not stay up gets the old files back, and the update says `COULD NOT INSTALL Grafana's provisioning files`; the next update tries again. On the store host with a tunnel it also installs or renews the [read door](#the-read-door). Everything else stays as installed until you run the installer again: the tunnel's unit and SSH settings, and Vector itself.

Vector reads the journal from the moment it is installed: earlier lines are not loaded. It reads the current boot only, so what a host logs after Vector stops at a shutdown is not sent either.

## Open it

From your own machine:

```bash
ssh -L 3300:127.0.0.1:3300 ai-server
```

Then open <http://127.0.0.1:3300> and sign in as `admin` with the password in `~/.local/share/atomaut-monitoring/admin_password` on the store. Your private network's own proxy to the store's 127.0.0.1:3300 works too.

The home page is **Hosts and failures**: the last 24 hours, with a host picker and a "Last 7 days" link.

- **Last line received** turns red after 10 minutes of silence from a host: its shipper or the tunnel stopped.
- **Units failing now**: one row for each unit whose last failure has no success after it (a `Finished` line, or a `Started` older than 5 minutes), with the last line it wrote.
- **Units that failed or restarted** and **Top 20 repeated errors**: the unit's name opens its matching lines. Numbers and ids are collapsed, so one error with many ids is one row.
- Each line is stored as `info`, `warn` or `error`. The dashboards, the alerts and `atomaut errors` count errors only; a warning stays searchable (`level:=warn`). The level is the first of these that applies:
  1. A line of a test unit or a run's scope, and the missing bridge or veth of a container that ended (`br-…`, `veth…`, said by networkd-dispatcher), are `info`. So are two lines PowerShell writes to the host's journal when a test's `pwsh` ends, stored under `powershell`: its listening thread ending with `Operation canceled.`, and the text of a script block. PowerShell's lines in a service of its own are judged as any other.
  2. A unit systemd marks failed, or a priority of `err` or worse, is an `error`.
  3. Quoted text is `info`: a line of a diff the updater printed, and what the board typed into a terminal.
  4. A level the line states is believed: ` level=info`, ` level=warn` or ` level=error` at its end, docker's own `level=` field, or the `WARN` or `ERROR` of Vector's own lines. A line the board logs while it stops ends ` level=info`, in place of any level it would state, since its calls are being cut. The board logs one message as one line, so a level at its end covers all of it.
  5. Some lines are known: a ticket's process that failed is a `warn`; tailscaled's `http: proxy error: context canceled`, the whole line, is `info`, since the reader of a page left before the answer; snapd with no updates available is `info`; so is `syslogin_perform_logout: logout() returned an error` from a `session-<n>.scope` or `ssh.service`, which sshd writes when a login with a terminal ends on a host with no `/run/utmp`; so is `Read error from remote host <address> port <n>: No route to host`, or the same ending `Connection timed out`, from those same units, which sshd writes for a client that is gone without closing its connection, as a laptop that sleeps is (the same line ending `Connection reset by peer` stays an error); and so is Vector's own `Invalid record from journald, discarding` for a text that begins `-- cursor: `: the `journalctl` it reads writes its place in the journal as Vector stops, which is no record, so none is lost.
  6. Any other line is judged by its text (`error`, `failed`, `refused`, `not found` and the like). A path (from `/`, `~/` or `./`, or one that ends in a file's extension) or a branch (`owner/words-with-hyphens`) that the line quotes is left out of that text.
- The board states the level of a read it asks again by itself (CI, pull requests, tickets). One that fails once is `info`; one that has failed for 10 minutes is one `error` that says what is not being done meanwhile, and one `info` line follows when it answers again. While GitHub or Linear answers nothing, that is one line for the outage and not one for each read. A read that nothing repeats, and a write that is refused, stay errors.
- An outage of GitHub is one `warn` when the board stops asking it (10 failed calls in a row), one `error` if it is still away 10 minutes after the first of them, and one `info` line when it answers again, with how long it was away and how many reads waited. A read refused meanwhile is no error: a line that quotes one states `info`, and a job log that could not be read for this is not logged. Only a read that is tried again is information: a write, a run or a request that ended without its result, and a read that nothing repeats, stay errors whatever they quote. That `error` is the one a repeated read would write, so there is one (HEY-503).
- The lines name what GitHub answered: the kind of call, the HTTP status (or `no HTTP status`), GitHub's first line and the reset time where it gave one, with a line that held a secret left out. A limit of one allowance (GraphQL, REST or search, of one account) holds that allowance alone, from its first refusal: one `warn` that says until when, and one `info` line when a call of it is answered again. The board waits until the reset GitHub gave, plus 2 seconds; with none, or one past or over 65 minutes ahead, it waits 60 seconds, doubled at each refusal in a row up to 15 minutes. When GitHub's answer shows an hourly allowance with nothing left, the line and every refusal say `GitHub's hourly allowance is used up until <time>` (HEY-692).
- A terminal's `machine.local.failed` is stored at once as an ordinary line. When no `machine.local.recovered` of its episode follows within a minute, one more line says so, as an error.
- Some lines say "error" and are no failure, and are not counted: a page server's access line (`announcement-emulator-frozen-pages`) with a status under 500; the kernel's AppArmor denial for `who`, for a headless browser under `unprivileged_userns`, and for the socket of a sandbox that a `locale` was started in; anything of a `*-frozen-pages-test-*` unit, which tests make fail; anything of a run's `agent-org-run-*.scope`, whose programs are not the board's (the run's record says when it failed); and a prune job's report of what it kept. The `/tmp` prune's report also states its own levels: ` level=info` on each line that names a path it kept or removed, and ` level=error` on the paths it could not remove, so those lines are read the same with no unit on them. This is decided on the host that writes the line, from the rules its last update left there; lines already stored keep their old mark.

### GitHub's allowances

Each App of `github.identity` has an hourly allowance for GraphQL and one for REST, and every worker on the host spends the same ones as the board (HEY-692). At most every 2 minutes, with a tracker refresh, the board reads each off a real call made as the App (about 30 calls an hour in each) and sends:

| Figure | Labels | What it is |
| --- | --- | --- |
| `atomaut_github_allowance_left`, `_limit`, `_left_percent`, `_resets_at_seconds` | `host`, `app` (its slug, or its role), `pool` (`graphql`, `rest`) | what is left. One that could not be read is not sent. An App that shows two counters at once is sent as the one with the least left, until its reset |
| `atomaut_github_points_last_hour` | `host`, `account`, `caller` (the script), `query` (what a GraphQL call reads) | the GraphQL points each caller spent in the last hour, the board's and the workers', from the `gh` wrapper's ledgers. The 20 largest of an account, the rest as `other`. The board's queries say their own cost; the rest share what the counter moved, which is an inference |

Under 20% left, `needs_attention` lists it under health and `check_in` has a line, such as `GitHub allowance low: atomaut-workers GraphQL, 12% left (600 of 5000), resets 18:15Z`. An allowance that cannot be read is said as `not read`.

**What the board spends on open pull requests.** It reads a repository's whole list (6 points for 10 pull requests) every 60 seconds, or every 5 minutes while GitHub's events of that repository arrive; an event reads the one pull request it names (1 point). With GraphQL under 20% left, or after it has spent 2,000 points on these reads in an hour, the list is read every 15 minutes and events wait for it. A read a merge decision or a person asks for is still made.

## What holds us back

The dashboard **What holds us back** (linked at the top of Hosts and failures) has one line at the top that names what holds back each host whose board sends figures, then one row for each host: processor use beside the job slots in use, who holds the cores and the booked memory, the commands that wait for cores, the tickets that wait, queued tickets by reason, runs by state, pressure, the processor's temperature, drive activity and drive space. The board's figures come from the host's own board once a minute, so a host that has no board, or whose board has no `metrics` set, shows none of them. A host with no processor sensor reads "No sensor on this host".

A queued ticket is counted under one reason, the first of these that applies:

| Reason | It means |
| --- | --- |
| Queue paused | the queue is paused |
| Blocked by another ticket | a blocker, shared files or a paused step below it |
| Held by the board | blockers or plan not read, a session, the CI budget, a held repository, the Claude allowance or login, a failing preflight or a draining update |
| Short of processor | the load is past the cores, or the run does not fit the free cores |
| Short of memory | the run does not fit the free memory |
| Disk under pressure | the host is under disk pressure |
| All slots taken | every job slot is in use |
| Starts on the next pass | nothing holds it |

**Is work queued?** reads "Nothing queued" while no ticket is queued.

**What holds us back now** says one of these for each host whose board sends figures, the first that applies:

| Code | Words | When |
| --- | --- | --- |
| 2 | Cores | a command has waited 60 s or more for cores, or a queued ticket is short of processor |
| 1 | No work queued | no ticket is queued |
| 3 | Slots | a queued ticket waits for a slot |
| 5 | Something else: see Queued tickets by reason | a queued ticket is held by a paused queue, memory or disk |
| 4 | Tickets waiting on tickets | a queued ticket is blocked by another |
| 5 | Something else: see Queued tickets by reason | a queued ticket is held by the board |
| 0 | Nothing: queued work is starting | none of these |

**Free cores a run could have held** sums, over each minute or more, the free cores that leases could have held at the moment they were sent, for wide leases and fixed ones apart. It is 0 unless the host is calm. **Oldest 'could hold' line** is how long the oldest such line of `atomaut budget` has stood, again for the two kinds apart, with a mark at 5 minutes.

A booked core is one held from others: a core a lease lent is not in it (HEY-616), and a lease that stated its least (a suite, or one with `--min-jobs`) is booked that from its start (HEY-634). **Who holds the cores** and **Booked memory** stack what each lease name has booked, the cores live runs hold outside leases, the cores heavy services hold, and what is free. **Booked memory** also has a band for each service that memory is held for, as `<name> (service)`. A host that cannot be read shows the booked figures only. **Booked and used cores**, directly under it, draws for each lease name the cores its leases have booked as a solid line and the cores their scopes and process trees use as a dashed one (for a lease with no scope of its own, only the work it runs in cgroups that are wholly its own). **Booked and used memory** draws, for each lease name, what its leases have booked as a solid line and what their scopes hold as a dashed one, neither stacked, with the number of commands waiting for memory on the right axis. A lease whose use a look did not see adds nothing to a used line. **Commands waiting for cores** counts commands short of cores, or held because cores are kept for an older one; those that wait for anything else are one line without a name. **Longest wait for cores** is the longest of the first kind.

**Tickets that wait** counts each ticket once. "On another ticket" is a queued ticket that another one holds, or a run that waits on a ticket or on another ticket's pull request. "On something outside the board" is any other run in a wait: a fleet job or lease, a CI run, another pull request, a session ask or background work. A run on a dialog question is in neither.

A lease's `--name` is free text, so it is cleaned before it is sent: lower-cased and split on everything but letters and digits, it loses the parts that are numbers, letters followed by two or more digits, or the team prefix of a ticket on the queue, and is cut to 40 characters (`unnamed` when nothing is left). Each figure has at most 20 names a send, the rest added up as `other`. A name that has gone is sent once more as 0, beside those 20. Other words of a `--name` are sent as written.

The figures are `atomaut_slots_used`, `atomaut_slots_total`, `atomaut_runs{state}`, `atomaut_tickets_queued`, `atomaut_tickets_held{reason}`, `atomaut_cores_total`, `atomaut_cores_free`, `atomaut_cores_runs`, `atomaut_cores_services`, `atomaut_cores_leased{name}` (the cores booked: held from others), `atomaut_cores_lent{name}` (the cores those leases hold on loan beside them, which any next ask is given, [services](services.md)), `atomaut_memory_free_bytes`, `atomaut_memory_leased_bytes{name}`, `atomaut_memory_lease_used_bytes{name}` (what the scopes and process trees of those leases hold; not sent where that cannot be seen), `atomaut_cores_lease_used{name}` (the cores those scopes and process trees use, over 30 seconds; not sent where that cannot be seen), `atomaut_memory_waits` (the commands that wait for memory), `atomaut_memory_services_bytes{name}` (the bytes held for a service beyond what it uses, where no lease covers it), `atomaut_core_waits{name}`, `atomaut_core_wait_longest_seconds{name}`, `atomaut_commands_waiting_otherwise`, `atomaut_tickets_waiting_on_tickets`, `atomaut_tickets_waiting_outside` and `atomaut_bottleneck`, each with the label `host`, and, with the labels `host` and `lease` (`wide` or `fixed`), `atomaut_cores_could_hold` and `atomaut_could_hold_seconds`. No ticket key, title or description is sent.

The suite slots are sent on the same minute (HEY-506), each with the label `host`: `atomaut_suite_slots_total` (how many suites the host's cores hold at their least, 3 cores each beside the reserve: it is no limit, since memory and pressure decide what starts, HEY-552), `atomaut_suite_slots_held` (suites that run), `atomaut_suite_slot_waits` (runs that wait to start), and, with the label `slot`, `atomaut_suite_slot_held_seconds` and `atomaut_suite_slot_holder_cores` (the cores the holder's processes used since the last send; a holder seen for the first time has none). A slot number that has been used and is free reads 0 in both. A run ended for doing nothing is logged at `level=error`, with or without a metrics store, naming its ticket, command and slot.

The board also sends the line for GitHub's jobs (HEY-690), each with the labels `host` and `organisation`: `atomaut_github_jobs{state="waiting"|"running"}`, `atomaut_github_job_wait_longest_seconds`, `atomaut_github_line_holding` (1 while it starts no new ticket there) and `atomaut_github_line_read_at_seconds`. While a reading fails, the jobs and the wait are not sent, so a gap never looks like an empty line. A held ticket counts under `other` in `atomaut_tickets_held`.

## How work flows

The dashboard **How work flows** shows how long each stage of a change takes, the pull requests, and the Claude and Codex allowance. It opens on the last 7 days, with a Host and a Repository picker, and one row for each repository. It links to the other two dashboards, and they link to it.

Its **Triage** row shows what [triage of held findings](triage.md) did: how long ago it last ran and how long the oldest silent failure or defect has waited, the notes of the last run, and the findings held. A board with triage off sends only what is held, and the other panels read "No data".

Its last row, **What the skills cost**, shows what [`atomaut skill-cost`](skill-cost.md) measures, in the same unit: the units a session by skill, and the parts of each skill, over the ticket sessions of the last 7 days. The board reads the transcripts under `~/.claude/projects` on its host once an hour, on a thread of its own; `CLAUDE_CONFIG_DIR`, which the command follows, does not move it. A session is read again only when a file of it changed in size or time, or could not be read. No ticket key is sent. A panel says "No data" when no ticket session used a skill in those days. A reading that fails is logged once, and the last figures stop after 2 hours.

Each host's board sends the figures once a minute, with those of "What holds us back". They are `retro`'s own, over the last 7 days, so each point covers a week and not a moment:

| Figure | Labels besides `host` | Value |
| --- | --- | --- |
| `atomaut_stage_seconds` | `repository`, `stage`, `share` (`median`, `nine_in_ten`) | the time a stage takes: `queued`, `planning`, `building`, `waiting_on_files`, `opened_to_first_review`, `last_approval_to_merged` |
| `atomaut_stage_runs` | `repository`, `stage` | how many runs or pull requests are behind it |
| `atomaut_pulls_7d` | `repository`, `result` (`merged`, `sent_back`, `failed_checks`) | pull requests; `failed_checks` are those that left the merge queue for failed checks |
| `atomaut_allowance_used_percent` | `provider` (`codex`, `claude`), `window` (`five_hour`, `week`) | how much of the limit is used. Codex's is sent by a board whose reviewer is the atomic one |
| `atomaut_allowance_resets_at_seconds` | `provider`, `window` | when it resets, epoch seconds |
| `atomaut_deployed_at_seconds` | `version` | when the release the board runs was deployed: the time of the tool's `current` link. A board run from a checkout sends none |
| `atomaut_triage_held_findings` | | the workers' findings and writer requests that are held |
| `atomaut_triage_oldest_serious_at_seconds` | | since when the oldest held silent failure or defect has waited, epoch seconds; none when there is none |
| `atomaut_triage_last_run_at_seconds` | | when the last triage run ended, or started while it runs, epoch seconds |
| `atomaut_triage_notes` | `result` (`filed`, `closed`, `would_file`, `would_close`, `left_for_owner`) | notes of the last triage run that had a result, and those left for the owner now. With `act` off it is `would_file` and `would_close` |

- **The board's own stages and `sent_back`** are worked out from its own files once an hour.
- **GitHub's stages, `merged` and `failed_checks`** are taken from what was last worked out for `check_in`'s news. The board asks GitHub nothing for Grafana, so they stop 2 hours after the last check-in, and a restarted board has none until the next one.
- **A figure too old to trust is not sent**, so its line stops: a `retro` answer older than 2 hours, and a reading of an allowance older than 3 hours unless that limit is spent, or one whose reset has passed.
- **Claude's allowance is what the status line of the board's live runs says.** Claude Code gives it to a status-line command after a run's first answer, to a claude.ai subscriber, and each window can be absent. The board's runs keep it in `claude-limits.json` in their ticket folders, removed when a run starts there, and their status line replaces any the person's own settings name; the board reads no login and asks Anthropic nothing. The newest reset of each window wins, and among its readings the highest use. With no run live there is no figure.
- A repository the board names has 0 pull requests when everything was read and none is its own, and no figure when a source could not be read.

At the bottom of **Hosts and failures**, **Log collector memory** draws one chart for each host: what its collector holds without the file cache, its limit (dashed) and its swap. The chart of a host whose collector has not been updated says "No data".

Every dashboard marks **deploys** (blue) and **restarts** of a host (orange), so that a change in a line can be matched to what was deployed. Each mark can be switched off at the top of the dashboard. A restart is the host starting (`host_boot_time`, from Vector), not the board's service restarting.

## Alerts

Grafana checks seven rules every minute (**Alerting → Alert rules**, folder `Monitoring`). A failure is identified by its host, its unit and its kind: `unit-failed` for a unit systemd marked failed, or, for an error line of the board's instance or watchdog, the line's text with numbers and ids collapsed. A success is a unit's `Finished` line.

| Rule | Fires when | Ends when |
| --- | --- | --- |
| Keeps failing | a unit failed 5 times in 3 hours (a board line: 20 times), at least once in the last hour, and for a unit, no success in the last hour | a success, or an hour without a failure |
| New, and repeats | 5 in the last hour, and none in the 7 days before the last 24 hours | an hour without 5, or a day after it first appeared |
| Far above its usual rate | 50 in the last hour, and over 10 times the hourly mean of the 7 days before the last 24 hours | the rate falls, or about a day after it rose |
| Stays failed | a unit's last event is a failure, nothing has started it for 15 minutes, and it either failed twice or more since its last success or its program refused to run (exit status 2), over the last 3 days | a start or a success, or 3 days without a line. The board stops listing a unit an update removed, or one that is gone from its host (below) |
| A log collector is near its memory limit | the most a host's collector used in the last 5 minutes, file cache left out, is over 85% of its limit (a collector with no limit raises nothing; a peak between two readings, 30 seconds apart, is not seen) | the last 5 minutes are at or below 85% |
| A host sends no numbers | a host's last load figure is over 10 minutes old: its tunnel, its Vector or the host is down | a new figure, or 7 days after the last one (a host taken away for good) |
| Should have happened | a unit of [`should-have-run.yaml`](../../host/monitoring/should-have-run.yaml) has no success within its time | a success |

"New" and "far above" stay silent for a host until the store holds more than 8 days of its lines, and "should have happened" for a unit until it holds a line of it older than the unit's time, so a new install raises nothing false. A unit that has run on a host and is then disabled or moved stays listed as "should have happened" until its lines are 30 days old. A service that is not a one-shot logs `Started` and never `Finished`, so its alert ends after an hour without a failure. An alert ends a few minutes after its rule stops holding. No notification is sent: the alerts are read in Grafana, and by the board (below). A line of the board that ends `error=<code>` is counted under that code, whatever its words: the codes are one list in [`error-line.ts`](../../src/ticket-mode/failure-alerts/error-line.ts), and such a line also names its `ticket=` and `run=` when it has them.

A unit that `atomaut update` removed can neither start nor succeed again. Where `tickets.monitoring.logs` is set, the board asks the store which units the auto-update service removed in the last 3 days (an update run by hand in a terminal writes no line to the store), and at its next refresh leaves out the "stays failed" item of one that has not failed since. Grafana's own page lists it until its lines are 3 days old. When the store cannot be read, the item stays.

A unit can also vanish with no update, as a transient unit of a test does, and then nothing can start it again. Only its own host can ask systemd, so each board on Linux looks every 10 minutes at the user units that failed in the last 3 days, and writes a `units gone:` line in its own log naming those systemd answers as not found and inactive, when that changes. The board that reads Grafana drops the item of a unit named there that has not failed since the line. A unit that is failed, or whose file exists, is not gone. A host that could not read its journal or systemd writes no line, so its items stay. Both the host of the unit and the board that reads Grafana must run a release with this.

A rule that Grafana cannot run, because the log store refuses its query, say, is not read as "nothing fails". The rule's state is `Error`, and the board lists one item for each such rule: `the monitoring rule "<name>" could not be run, so what it watches for is not seen`. The alerts that rule had firing disappear after a few minutes and return once it runs again. So a list that shows none of them beside such an item does not mean that nothing fails.

To change a threshold or the list, edit the files of [`host/monitoring/`](../../host/monitoring/) and run the store's install again. An `atomaut update` puts the release's alert rules and data sources back. The rules are proven by a replay of one bad day in a throwaway store, on a host with Docker (about 4 minutes), and "stays failed", "a host sends no numbers" and the collector's memory by tests of their own (a few minutes each):

```bash
ATOMAUT_HOST_TESTS=1 node --import ./src/test-host/test-host-setup.ts --test src/monitoring/replay.host.test.ts src/monitoring/stays-failed.host.test.ts src/monitoring/silence-rule.host.test.ts src/monitoring/collector-memory.host.test.ts
```

## A project's dashboards

A project puts its Grafana dashboards in a `grafana/` folder at the root of its repository, one `*.json` file each, and the store host takes them by itself. Name the repositories in the store host's file:

```json
"tickets": {
  "monitoring": {
    "dashboards": ["example/shop"]
  }
}
```

Every `atomaut update` on the store host that installs atomaut's units (about every 10 minutes; not on a ticket-only host), and the store's install at its end, reads the files directly in `grafana/` of each repository, at its default branch, as the GitHub account the update runs under. So a merged dashboard is in Grafana within about 10 minutes, under its own title. Each file goes to `grafana/dashboards/projects/<owner>/<name>/` in `~/.local/share/atomaut-monitoring`, a folder that is the tool's alone. No container is restarted. An installed file also gets the deploy and restart marks, for all hosts (see [How work flows](#how-work-flows)); an annotation of the same name that it already holds is left as it is. The same update replaces atomaut's own dashboards when the release holds others, and removes one that an earlier update or install put there and the release no longer holds.

A file kept elsewhere, or on another branch, is named on its own:

```json
"tickets": {
  "monitoring": {
    "dashboardFiles": [
      { "repository": "example/shop", "path": "ops/shop.dashboard.json", "branch": "main" }
    ]
  }
}
```

`branch` is optional and means the default branch. A repository is in `dashboards` or in `dashboardFiles`, not both, and two files of one repository cannot end in the same name, since each is installed as `projects/<owner>/<name>/<file name>`. These files are judged and installed like the others, after those of `dashboards`, in the setting's order. One that cannot be fetched keeps its installed copy, also when the answer is that there is no such file, since a wrong path, a wrong branch and lost access say the same. Its copy is removed when its entry leaves the setting.

The update's output says each file it installs, replaces or removes, and says nothing when nothing changed. A file is refused, with the repository, the file and the reason, and the update says `COULD NOT INSTALL the dashboards`, when:

- its name is not letters, digits, `.`, `_` and `-` ending in `.json`, or it is larger than 1 MB;
- it is not a JSON object with a `panels` list;
- it has no `uid` of at most 40 letters, digits, `-` and `_`, or no `title`;
- its uid or its title is used by one of atomaut's dashboards, by a file somebody copied into the dashboards folder (the line names the file to delete), or by a file that comes before it: repositories in the setting's order, files by name, then `dashboardFiles` in its order. Grafana saves no dashboard of the folder while one uid or title is used twice.

An installed file of a `grafana/` folder stays when its repository cannot be read (a `level=warn` line says so) or when its new version is refused. It is removed when it is gone from the repository, when the setting no longer names it, or when a file that comes before it now has its uid or title. A private repository the account cannot read is one that cannot be read, and so is one whose file tree is too large for GitHub to list whole.

Each file the last update could not install, or could not read, is an item of the Health lane of `needs_attention` on the store host's board, which says why and whether an older copy stays. It goes once an update takes the file. The update leaves this list in `dashboard-problems.json` in `~/.local/share/atomaut-monitoring`.

## On the board

A container of the store that restarted, or was killed for memory, is said on the board of the store host, with its name, how often in the last 24 hours (or since the board last looked, when that is over a day ago) and why: at the container's own limit, while the host was out of memory, or not for memory (read `docker logs`). `needs_attention` lists it in its Health lane, `check_in` counts it under `health:`, and `check_in` also says it on a `Store:` line when the board found it inside the check-in's window. The board reads `docker inspect` and the kernel's lines (`journalctl -k`) at each tracker refresh, which needs no privilege its user does not have; a kill inside a test's own limit names no container of the store and is not counted. The board's first look only takes the restart counts down (HEY-511).

When the board's own host has I/O `full avg10` at 10% or more, the board looks every 5 s for threads of its user's processes that wait for a forced save (`jbd2_log_wait_commit` in `/proc/<pid>/task/<tid>/wchan`), and `check_in` names them under `Pressure:`, by program and run, over the last minute (HEY-487):

```
Disk: 57 of 58 threads waiting for a forced save were chrome-headless (A11-1052 41, A11-1042 16)
```

The counts are sightings: a thread seen waiting at two looks counts twice. `no thread seen waiting for a forced save` means the pressure has another cause, or a process the board cannot look into. A calm host, or one with no pressure figures (macOS), has no such line. `GET /api/host` gives the same figures as `pressure.forcedSaves`.

With `logs` set, `needs_attention` also lists the failed units of every other host that ships its journal to the store (HEY-330; see [A service stays failed](troubleshooting.md#a-service-stays-failed)). Each board writes a `units down:` line in its own log at its first refresh, at each change and every 10 minutes, and this board reads the newest one of each host from the last 24 hours. Items of a host that has been silent for 30 minutes say when it last spoke. Both hosts must run a release with this. The store's install need not be run again.

The board reads the stack only when its host file says where it is, and each part is optional:

```json
"tickets": {
  "monitoring": {
    "grafana": "http://127.0.0.1:3300",
    "tokenFile": "/home/<you>/.local/share/atomaut-monitoring/viewer_token",
    "logs": "http://127.0.0.1:9428",
    "metrics": "http://127.0.0.1:8428"
  }
}
```

The store's install makes the token (a Grafana service account `atomaut-board` with the Viewer role, in a mode-600 file it never prints) and says the line to set. Restart the board after you set it.

- `grafana` and `tokenFile`: at each tracker refresh, each failing host, unit and kind is one `failure-repeats` item of `needs_attention`, for the managing agent, gone when its alerts end. **Set these on one board only, the store host's**, or each alert is an item on every board. A Grafana that cannot be read keeps the last items for an hour, then is one item that says so. To make a token by hand, add a Viewer service account under **Administration → Service accounts** and put its token in the file.
- `logs`: `atomaut errors [--since=1h] [--host=] [--unit=] [--json]`, and the `errors` tool of `atomaut mcp`, list the failed units and repeated errors. A query the store has no memory for is asked again three times before the refusal is said. Agents run the command; they need no port of the store and no password. On the board that has `logs` it answers for every host that ships to the store.
- `logs` also serves `atomaut ticket:journal --host=<name> --match=<text> --since=<time> [--until=<time>] [--unit=<name>] [--json]` (HEY-582): the lines of one host, at every level, that hold the literal text, at most 30 days back. It prints the number of matching lines, the newest 20 (each cut at 300 characters, except a doctor row, which is left whole) and the host's first and last line in the window. Exit 0: the window is covered, meaning no stretch of more than 10 minutes (ends included) has no line of the host. Exit 1: an argument it does not take. Exit 3: no store, a store that does not answer, no line of the host or the unit, or a gap, on which it still prints what matched. A line that holds a secret, or one logged after the collector stopped at a shutdown, never reaches the store, and the newest minutes may not have arrived yet.
- Each board writes its `atomaut doctor` rows to its journal once a UTC day (HEY-653), so the same command answers what another host's doctor said: `atomaut ticket:journal --host=<name> --match="doctor row: <row name>" --since=48h`.
- Each board on Linux also writes its run scopes' CPU figures to its journal every 5 minutes (HEY-717): one `scope figures: host release= runs= cpu_some_us= cpu_some_avg300=` line, then one `scope figures: run <unit> since=` line for each run, with the microseconds its run scope (`run_`) and the scope of its bare commands (`bare_`) waited for a processor (`wait_us`) and were throttled (`throttled_us`), and their quota periods where the line has room. The counters only grow, so take the difference of two lines of one `since=`. Search them with `atomaut ticket:journal --host=<name> --match="scope figures: host " --since=30m`, then `--match="scope figures: run <unit> "`. A host whose host line the store got in the last 48 hours counts as `<host>-cgroup-files` for After-merge checks.
- Without `logs` but with `metrics` (a shipping host), the same command and tool answer for every host [through the read door](#read-the-lines-and-figures).
- With neither (a host with no monitoring stack), the same command and tool answer for the board's own host, from its systemd journal, by the rules the store's lines are made with. The first line says so. Nothing crosses a host and no setting is needed. It reads at most 24 hours back, and another `--host` is refused. The board's user must be able to read the whole journal (group `adm` or `systemd-journal`), or the list misses other users' and system units, and its first line says that too. A host with no systemd journal (macOS) is told where to look.
- `metrics`: the calls the board's own thread made to the tracker, GitHub and herdr in the last hour (not the page's reads, which `/api/health` adds), and how many failed, as `atomaut_calls_last_hour` and `atomaut_call_failures_last_hour`, `atomaut_loop_holds_last_hour` and `atomaut_loop_hold_longest_ms_last_hour` by host (how often the board thread was held over 1 s in the last hour, and the longest hold in ms; the journal names what ran, at most one line a minute, `the board thread was held …`; `ATOMAUT_LOOP_HOLDS=off` in the board's environment turns the watcher off, to measure its own cost, when the board next starts, and the two figures are then absent), and `atomaut_loop_hold_over_2s_longest_ms` by host and `held_by` (for each call that held the thread over 2 s in the last hour, its longest hold in ms, the ten longest; the "Hosts and failures" dashboard's panel "Board thread held over 2 s, by what held it" shows it), and once a minute the figures of [What holds us back](#what-holds-us-back). A host that ships to the store needs this setting too. On a shipper, `http://127.0.0.1:8428` is the tunnel's end at the [read door](#the-read-door), where the board also reads.

## Secrets

Vector drops the whole line when it matches a pattern of [`secret-patterns.json`](../../host/monitoring/vector/secret-patterns.json), before the line leaves the host, and sends only its time, text, host, unit and kind of event. The dashboard counts the dropped lines. A pattern list cannot know every secret. Vector judges each journal entry alone. An entry that holds a whole private key block, in one line or several, is dropped whole. Of a key printed as one entry for each line it drops the BEGIN and END lines, each full line of base64, a padded last line and PGP's checksum line: a last line under 64 characters with no `=` padding looks like any word, and is stored. The list is also what the board hides secrets by in its own log, in the excerpts of CI logs and in the texts it shows, where a key block is hidden from its BEGIN line to its END line. After `cookie:`, 256 characters or more with no blank and no `=` are hidden with all that follows them in the same text. A text that a pattern cannot be run on, which takes an unbroken run of some megabytes, counts as a secret and is hidden whole. So scan a host and add what is missing:

```bash
node ~/.atomaut/tool/current/src/monitoring/scan.ts
```

It prints counts by unit and pattern, never the text.

A pattern you add must take time in line with the length of a line, since a board judges stored lines on its own thread, and it may use no lookaround, which Vector does not take. Give it a row in [`secret-time.test.ts`](../../src/monitoring/secret-time.test.ts), which fails for a pattern without one.

Many matches are no secret of yours. A server of saved web pages (`announcement-emulator-frozen-pages`) logs a request line for everything a page asks for, and third parties' public values and parts of URLs in them match `google-api-key`, `telegram-token` and `named-secret`. Those lines are dropped all the same, so they are missing from the dashboard too.

## What it costs

On the store, while the stack runs:

```bash
node ~/.atomaut/tool/current/src/monitoring/load.ts --minutes=30
```

It prints the bytes the stack writes per second against the 0.1 MB/s limit, its memory and the size of its volumes. A container that hits its memory limit is killed and restarted. `docker inspect` shows `OOMKilled`, which can read `false` again after the automatic restart, so look at `RestartCount` and the kernel's log (`journalctl -k`) too. Report what it needed before raising a limit. The metrics store's limit has the figure it was set against written above it in [`compose.yaml`](../../host/monitoring/compose.yaml): on 2026-12-27 it used at most 194 MiB with 973 series and every dashboard's queries asked once a minute.

## Remove it

On the store, then on each shipper:

```bash
node ~/.atomaut/tool/current/src/monitoring/install.ts --role=store --uninstall
```

```bash
node ~/.atomaut/tool/current/src/monitoring/install.ts --role=shipper --uninstall
```

The stored lines and numbers (the `atomaut-monitoring_*` Docker volumes), the password, Vector's checkpoints and the tunnel's key stay. Remove the key's line from the shipper's `authorized_keys` by hand.
