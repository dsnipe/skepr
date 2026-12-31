# The web app

Skepr is also a web app: the same spaces, Assistants, tasks, cards, artifacts and settings as the Herdr window,
on a phone, a tablet or another computer's browser, on the same data.

## Where it is

`https://<this machine's tailnet name>/skepr/`, shared only on your tailnet with `tailscale serve` (never funnel,
never the open internet); or the always-on machine you serve it from (below). Instead of the tailnet you can reach it
through your own Cloudflare Tunnel, always behind Cloudflare Access ([Cloudflare](#cloudflare)). Skepr settings → Phone & web shows the link and a QR code for your phone. It needs Tailscale
running here; without it the service still runs, with no web app.

Another HTTPS port: when something else on this machine already holds the tailnet's 443 (a reverse proxy, a container
publishing 443, a `tailscale serve --tcp 443` forward), `skepr web https-port 8443` moves it to
`https://<this machine's tailnet name>:8443/skepr/` within seconds, and every link Skepr gives follows
(`./install.sh --https-port 8443` sets it at install; updates keep it; `skepr web https-port 443` goes back, and
`skepr web https-port` alone says the one now). When sharing fails, Settings → Phone & web and `skepr doctor` say
tailscale's own reason, and name a free port when the one asked for is taken. A port is this machine's own: serving from
another machine uses that machine's.

Who gets in (over Tailscale): only the tailnet login that owns this machine (Tailscale's own identity header, checked against the
connection it came on). A page from anywhere else can't change anything: writes need the app's own origin.

## Remote access: Tailscale, Cloudflare or nothing

One setting per machine that serves the web app: Skepr settings → Phone & web → Reach it through, or
`skepr web tailscale`, `skepr web cloudflare on`, `skepr web off`. Tailscale is the default and works as
described above. One way at a time: the other stops being served and its open connections are cut, and both the screen and the
command say so before or as it happens. This machine's own window and command line always work. `skepr web status` says which way is on and,
for Cloudflare, the exact link. After Served from moves the web app, the new machine's own setting applies.

## Cloudflare

For a phone that can't run Tailscale next to another VPN. **What the web app opens is as good as a shell on every
connected machine** (live terminals, sending as you, accepting and merging, files), so it is only ever exposed behind
Cloudflare Access, and Skepr checks Access's signature itself as well.

Skepr installs and runs no `cloudflared` and asks for no Cloudflare key or API token. You need a domain whose DNS is
on Cloudflare and a Zero Trust organisation (the free plan is enough). In this order:

1. **Create the Access application first**, before the hostname exists, so it is never reachable unprotected. Zero
   Trust → Access → Applications → Add → Self-hosted:
   - domain `shep.<your-domain>`, the whole host, no path;
   - login methods: One-time PIN (and Google if you like); turn every other one off;
   - policy **Allow**, include **Emails** = your address only. Never "Everyone", a whole email domain or a service token;
   - session duration 7 days (or 24 hours);
   - cookies: HttpOnly on, Binding cookie on, SameSite Lax (Strict can loop).

   Note the application's **AUD tag** and your **team name**. They are identifiers, not secrets.
2. `brew install cloudflared`, then `cloudflared tunnel login` and `cloudflared tunnel create skepr`. The tunnel's
   credentials file in `~/.cloudflared` is yours: never paste it anywhere.
3. Write `~/.cloudflared/config.yml` (7788 is Skepr's port; `skepr doctor` says if yours differs):
   ```yaml
   tunnel: <tunnel-id>
   credentials-file: /Users/<you>/.cloudflared/<tunnel-id>.json
   ingress:
     - hostname: shep.<your-domain>
       service: http://127.0.0.1:7788
       originRequest:
         access:
           required: true
           teamName: <team>
           audTag: [<aud tag>]
     - service: http_status:404
   ```
   No `httpHostHeader`: Skepr must see the real hostname. Check it with `cloudflared tunnel ingress validate`.
4. `cloudflared tunnel route dns skepr shep.<your-domain>`, then `cloudflared service install` (runs while you're
   logged in and reads `~/.cloudflared/config.yml`). To run it from boot instead, move the config and credentials to
   `/etc/cloudflared` and use `sudo cloudflared service install`. Until step 5 Skepr refuses everything that comes
   through.
5. Tell Skepr, on the machine the tunnel runs on (the one that serves the web app):
   ```
   skepr web cloudflare on --host shep.<your-domain> --team <team> --aud <aud tag> --email <you> --confirm "Access protects this hostname"
   ```
6. `skepr web check-access`: one request to your hostname, which must be answered by Access's login redirect.
   Anything else prints FAIL. `skepr doctor` does the same, sends this machine's service a forged token (it must
   refuse it) and reads `config.yml`. Neither can see who your policy lets in: check that in the dashboard.

**On the phone.** Open `https://shep.<your-domain>/skepr/`, give your email, type the PIN from the mail. Add to Home
Screen works; on iOS the home-screen app keeps its own sign-in, so it asks once more. When the session ends the app
says "Signed out of Cloudflare": reload and sign in. Alerts belong to a link: turn them on again on the new one.
Features that need to know which tailnet device you are on (a companion app, the glance feed's quieting of web alerts)
don't work through Cloudflare.

**What Skepr accepts.** Only a request that has all of: your hostname as its Host, that origin (for writes and
sockets), a `Cf-Access-Jwt-Assertion` signed by your team's keys, not expired, for your AUD tag and your email, on a
connection opened by a process named `cloudflared` run by you or root. Anything else is refused; the local token is never
taken from anything that came through Cloudflare. Open sockets are closed when the sign-in ends or the setting changes.
Each decision is one line in the service's log (`access: <email> <kind> ok|why`), without contents or tokens. Signed in
through Cloudflare you can turn remote access off, but not change who gets in.

**Turning it off.** `skepr web off` (or Settings → Phone & web → Reach it through → Nothing): the hostname is refused at once, even
with the tunnel still up, and open connections are cut. Then stop the tunnel too: `cloudflared service uninstall` (with
`sudo` if you installed it with `sudo`). From anywhere else, set the Access policy to Block or delete the DNS record,
and Revoke existing tokens in the dashboard; a connection already open may stay until the tunnel stops.

## How it runs

- One always-on service, `~/.local/share/skepr/service/main.ts` on Bun, kept running by `systemctl --user`
  (`skepr.service`) or launchd (`dev.skepr.service`). It listens on `127.0.0.1:7788` only
  (another port: `./install.sh --port <n>`, kept for updates). Once the port is its own, it writes the port and a fresh
  id into `~/.local/state/skepr/service/service.json`; the window (`lib/local.js`), the CLI and a voice call read the port there
  and send the token or the shared state only when `/api/health` answers that id, never to another app on the port.
- A service that hangs (running, but not answering) is replaced by the Herdr window: after three looks in a row, 10 s
  apart, with no answer in 5 s, the window ends that process (only Skepr's own, by the pid in `service.json`) and it
  starts again, so the web page is back within a minute. On an overloaded machine (load above 2 per core) a service
  that is only waiting its turn, or still getting CPU, is left alone. At most one such restart in 10 minutes and three
  an hour; each one is a line in `service.log`. With no window open (a web-only install) nobody does this.
- It reads what the window reads, through herdr-core (`hc`): the spaces, Assistants, chats and task lists of every
  connected machine, and herdr-task's files. Shared choices (pins, sidebar sections, what notifies you, the switches of General)
  live in its shared document, which the window keeps in step (`lib/bridge.js`). As the window does, it reads a task
  list again only once its file changed, one read for a bunch of changes.
- Background work runs once: the scheduler's tick, serving secrets to other machines and the ask flags go to the
  service when the window's layout is 3.1 (the window sees it in `/api/health` and leaves them to it).
- The logic both sides share is in `core/` (plain JavaScript): the mods get copies (`bin/sync-shared`), the service
  imports it. `lib/features.json` lists every feature with its Herdr side, its web side and its shared logic;
  `test/test_repo.py` checks both sides are there.

## Projects in the space list

With the [Projects add-on](addons.md) on and a project made, the space list, on a computer and a phone, is in this order:
**Pinned**, the projects (in the order of their first spaces in the list), your own sections, then the other spaces under **No
project**. A project is its name and colour over its spaces; a click on the name folds it, and the fold is this
browser's. A folded project still shows the space you are in and its unread ones. The heading says how many of its tasks wait on you, or how many are ready when none wait, and opens Tasks (on a wide screen narrowed to the project; the phone's Tasks always shows every project);
**Lead** opens the lead's chat. A space in a project stands in its project, not in a section, and is not dragged; a
pinned one stays in Pinned. With several machines a project is one group, a row of another machine has a small tag with
its name, and a line for each machine under the list keeps its menu and meter. A closed space of a project is not
listed here (the window lists it). Projects are made and changed in the window or with `hp`. Without the add-on, or
with no project, the list is grouped by machine as before. The grouping rule is the window's own
(`lib/project-groups.js`).

## Native on both sides

- Artifacts: a recipe (`core/recipe.js`) is drawn natively by the window and as HTML on the web.
  `herdr-artifact convert` turns an older drawn artifact into a recipe.
- The task browser: Kitty in the window, a live view of the same browser on the web. Neither has a tab for it: it opens
  from **Open browser** under an agent's question (a sign-in, a captcha) or on its waiting card, and from the task's
  menu (**Watch its browser**, while it runs), with **‹ Chat** back.
- Voice calls ([an experiment](experiments.md#voice-calls), off by default) and dictation: the machine's microphone in the window, the phone's on the web, through the service
  (the same ElevenLabs voice agent, `core/voice.js`; ElevenLabs speech to text, Scribe, for dictation, with the
  same key). You can talk over the agent to interrupt it: the browser cancels its echo on the web, and on a Mac
  the window's call runs the mic and speaker in one helper with Apple's echo cancellation (`herdr-audio call`,
  `mods/chat/mac-audio.swift`; other apps' sound dips slightly meanwhile). Where that can't run (Linux, no voice
  processing, the helper failing), the call goes on with the mic hushed while the agent speaks (`mods/chat/audio.ts`
  callAudio). Dictation writes the words while you speak (realtime Scribe: the page with a single-use token from
  `/api/dictate/live`, the window's `record.ts` with the key in memory), so Done lands them in about 0.2 s; the
  recording is uploaded to `/api/dictate` only when the live words can't come. In the window on a Mac, dictation can
  run on this computer instead ([dictation.md](dictation.md)): no key, nothing leaves it, the text lands at Done. The web
  app and a phone always use ElevenLabs. On a keyboard the web app has the window's
  [keys while recording](dictation.md#finishing-a-recording): Enter sends, Esc cancels. The voice agent has these Skepr tools: `look`, `open`, `send`, `screen`, `act`, `call_view` and `hang_up`
  (`core/voice.js` TOOLS), answered by the service with the web app's
  reach (`service/voice-tools.ts`): `look` reads anything (the call's context, any chat or a search in it, spaces,
  machines, tasks, a task's summary and checks, Needs you, news, automations, settings, secret names,
  artifacts), `open` shows something in the app the call runs in: the very page or window that started it (the page gets
  a `nav` message on its call socket and answers `navved` with what it shows; the window's chat mod gets `nav/*.json`
  in the call folder and answers `navved/*.json`). The agent hears it's on screen only after that answer, else why
  not (`navWords`). Spaces are found with their machine's names, the serving one's key too ("server Home" while it
  calls itself This computer); several that fit make it ask which. `send` writes as the person to any chat, and `act` runs one of the web app's
  actions only after the person said yes out loud (`confirmed`). The window's call asks its own machine's service
  (`POST /api/voice/tool`, local token); without it only its own chat works. Both sides tell the call what the app shows
  (the page's `where` message, the window's `where.json`). The agent's spec carries a fingerprint (`SPEC`): an agent
  made from an older one is PATCHed on the next call (`ensureAgent`).
  It speaks briefly (one or two short sentences), stays quiet through silence (`turn_timeout` -1; only 30 minutes
  of silence or a two-hour call ends it) and ends the call itself with `hang_up`, only after the person's
  yes to "Are you sure you want to end the call?": the socket closes cleanly, so the page (an `ended` message) and the window let its "Bye."
  play out and close without an error.
  `screen` (`core/screen.js`) is the fallback for what `look`, `open`, `send` and `act` can't do: the app that
  started the call reads what it shows as numbered things, as a screen reader would (`e7 tab "Artifacts" selected`),
  and does one action on one (click, type, select, scroll, a key, back, close), then answers with its screen again.
- ElevenLabs usage: the serving machine's Plan usage (Settings › Machines) shows the plan's credits left
  beside Claude Code's and Codex's, read by its service with the voice key (`GET /v1/user/subscription`, core/voice.js
  `readUsage`) every 10 minutes (Refresh at most once a minute), as `limits.elevenlabs`, so a
  call's `look` sees it too. Hidden with no key, or with Dictation and Voice calls both off. A key without "User → Read" shows a hint to
  give it that. The API gives no voice-agent minutes: credits only.
  The page reads its own DOM (`web/plugins/voice/screen.ts`: roles, names, states; only the top modal dialog while one
  is open; refs stay with their element for the whole call); the window reads its frame (`mods/chat/call-screen.js`:
  spaces, tabs, the side panel's and a task's tabs, a few commands, the call's chat scrolls) and says what it can't
  reach (inside another mod's drawing, its dialogs, keys). A click on something that deletes, merges, stops or ends
  the call is held until the agent says the person said yes (`risky`). The prompt has the agent use look, open, send and
  act first. `open` also shows the shown space's Artifacts, Files and Changes panels and its Assistant's terminal (a
  space named: that space first, then its panel), Tasks filtered by a state and words, and a Settings page by its
  spoken name.
  With Voice calls on, a call is with Skepr itself, not one chat. It starts from the voice button beside Search in the
  sidebar's brand row (on a call it turns into Mute and End in one outlined capsule, no card under it), or a
  phone's voice button at the end of the bottom bar (on a call Full screen, Mute and End in the same capsule). A chat's box has no call button: its round button is always Send, grey until there is something to send; where neither brand row nor bar shows, the strip sits at the top.
  A web call opens full screen (always dark: Skepr, its clock, an orb that breathes while it listens,
  swells with whoever speaks, swirls while it thinks or works and greys while muted; only Minimize, Mute and End).
  Minimized, the bar and strip show Full screen, Mute and End; the brand row Mute and End. Whatever
  the voice opens or does on the page minimizes it, and its screen tool never reads it (`[data-call-screen]`).
  The agent's own `call_view` tool (full or minimized, a `{ kind: "call" }` nav) sets the view, never screen clicks; an
  action that itself made the call full screen isn't minimized again (`stepsAside`). `/api/voice` takes
  no chat. What it hears (`service/voice-hear.ts`): the replies and status of every chat it sent to and of the one on
  screen, and anything new anywhere that needs the person (a question, a secret, a task Ready), queued until the
  person and the voice are both quiet, several said as one. The window's call asks `POST /api/voice/hear` for the same.
  What the voice opens gets an "Opened by voice" tag for a few seconds.
- Keys: the window's keys work in the web app too (Settings → Keyboard shortcuts on a desktop). On a computer, with a
  terminal shown in place of a chat, what you type goes to it without a click while it is in plain view, no menu or dialog
  is open, and nothing outside its column has the focus. A field, a dialog, a menu, Settings or a panel beside it keeps
  its keys; a click on the terminal gives them back. Ctrl+` goes back to the chat.

### Pictures in a reply

Two kinds of fenced block show as a picture in a chat, in the window and in the web app alike. What decides is the block's
first line, not who wrote it. The block's bar has **Source** (then **Picture**) to switch, and **Copy** always copies the source.

- ```` ```figure ````: a drawing made of text, such as boxes and arrows. It is never wrapped: a wide one scrolls sideways.
  `{name:words}` colours words; the names are `accent`, `warn`, `ok`, `note`, `dim` and `strong`. Anything else in braces shows as
  written. Over 200 lines, or with a line over 1000 characters, it stays code.
- ```` ```mermaid ````: a [Mermaid](https://mermaid.js.org) diagram. Flowcharts, sequence, class, state, entity, gantt, pie, xy,
  quadrant, mindmap, journey, kanban, git and timeline diagrams are drawn. One with a mistake in it, or not finished yet, stays code.

In the window, Skepr draws the diagram on this machine with Bun, never in a browser or by an outside service. Until the picture
is there you see the code, and a click opens the picture large. A diagram over 20,000 characters,
one with a formula (`$$…$$`), or one that takes longer than 15 seconds, stays code. Links in a diagram don't work there.
The pictures are kept in `data/chat-diagrams` in Herdr's app folder, at most 500, and one not shown for 30 days is removed. There is nothing to install or turn on.

## Install

`./install.sh` installs the window's layout and the web app. `./install.sh --web` installs the web app alone (no
Herdr window): its spaces are the service's own. Either builds the web app from a fresh clone (with Bun, installed
from bun.sh if it's missing), and `skepr update` updates the same kind. Skepr settings → Phone & web turns the web app off
and on; the service keeps its background work either way.

## Serve from an always-on machine

A laptop sleeps, and its web app with it. Serve it from a machine that stays on instead: an always-on desktop, a cloud VM, any
machine linked over herdr-core (`hc machine add`, or Add machine in the sidebar). The Herdr window stays where it is.

- **Skepr settings → Phone & web → Served from**, in the window or the web app: this computer and every linked machine, with
  its system and Offline when it is. Pick one and confirm; to move it back, pick This computer.
- Or from a terminal: `skepr web serve-from <machine>` (`here` moves it back), `skepr web status`. Its
  `/skepr` already shared to something else there: `--take-link` sets that aside, and moving away puts it back.

What a move does, in order: installs Skepr's web service on that machine over the link, or brings it up to date
(`~/.local/share/skepr`, under launchd on macOS or a systemd user unit on Linux; Bun from bun.sh when it has
none; what it replaces is backed up and `skepr uninstall` there puts it back), copies the pins, sidebar, what notifies you,
settings and role instructions over, then tells every machine. The new one shares
`https://<its tailnet name>/skepr/` (127.0.0.1 only, never Funnel), the old one stops sharing its link, and
Settings → Phone & web shows the new link and its QR code everywhere. It needs Python 3.8+, herdr-core and Tailscale there.

### One truth, wherever it is served

- **The host** (the machine serving the web app) holds the shared data: the `skepr` document (pins, the sidebar's
  sections and icons, what notifies you, the switches of General), `~/.config/skepr/settings.json` and the role instructions. Chosen
  because it is the one that stays on: a pin made on the phone lands there with the window's machine asleep.
- **Every other machine's service** reads and writes the shared document there, through herdr-core's link, and keeps
  its own settings file and role instructions merged with the host's every 5 s (each side's own changes go to the
  other, the host's when both changed one thing). Its window works as before on its own copy. While the host can't
  be reached, the window keeps its copy and catches up when it's back.
- **Names** are each machine's own (the laptop calls the server `server`, the server calls the laptop `laptop`): the shared
  data is moved between them through herdr-core's machine ids (`core/host.js`).
- **Which machine serves** is a herdr-core document on each machine, `shepherdr.host`: the newest record wins. A
  machine believes only its own record and the host's (a box it merely links, like a VM running agents, can't make
  itself the host). The host hands a move on to the machines it links, so one asleep at the move learns it on waking.
  No record (before any move): each machine serves its own, as before.
- **The host's spaces list**: its own and every machine it links. Link the host back to the window's machine
  (`hc machine add` there) so the window's spaces show on the web; asleep, they read Offline and the rest goes on.

### Nothing runs twice

| Work | Runs on |
| --- | --- |
| The task tick, the automations scheduler's check (herdr-task) | each machine with a Skepr service ticks its own; the host ticks the machines with none (VMs) that any service ran tasks on; another service ticks those only while the host can't be reached (herdr-task's lock keeps two ticks of one machine apart). A tick gets 2 minutes, then it is stopped; `/api/health` and `skepr web status` say when the last one finished and whether it is overdue ([Develop](develop.md), Time limits) |
| Automations | each machine's own scheduler (one per machine: herdr-task's lock); the tick above only checks it runs |
| News, the memory guard, retries of cut turns | inside each machine's tick, so with it |
| Push alerts to phones | the host only (the pages subscribe there) |
| The phone and watch app's glance feed ([glance.md](glance.md)) | the host only |
| A web page's question cards (the ask flag; the cards read and answered there) | the host, on the agent's machine through the link |
| Serving secrets to another machine's agents | the machine holding the vault (herdr-secret refuses elsewhere) |
| Sharing `/skepr` on the tailnet | the host only |

Phones subscribed to the old link's alerts subscribe again on the new one (a push subscription belongs to its
address). The window's machine shows the host's link; the service there answers its own window only.
