<h3 align="center">
  <img src="assets/icon.png" width="80" alt="Logo"><br><br>
  Better alerts
</h3>

<p align="center">
  Sounds and alert cards for <a href="https://paseo.sh">Paseo</a> agents and terminals
</p>

<p align="center">
  <a href="#alerts">Alerts</a>
  ·
  <a href="#install">Install</a>
  ·
  <a href="#settings">Settings</a>
  ·
  <a href="#more-than-one-host">More than one host</a>
  ·
  <a href="#how-election-works">How election works</a>
  ·
  <a href="#turn-off-paseos-own-notifications">Avoid double alerts</a>
  ·
  <a href="#limits">Limits</a>
  ·
  <a href="#license">License</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Paseo-%E2%89%A5%200.18.0-7253b9?style=flat-square" alt="Paseo 0.18.0 or later">
  <img src="https://img.shields.io/badge/floating%20cards-Windows%20%7C%20macOS-2672af?style=flat-square" alt="Floating cards on Windows and macOS">
</p>

<p align="center">
  Custom sounds and alert cards for seven agent and terminal events,<br>
  from every host Paseo is connected to.<br>
  In the app while Paseo is focused, or as a <b>floating card</b>, a <b>silent system notification</b>, or an <b>in-app card</b> while it is in the background.
</p>

<p align="center">
  <img src="assets/preview.png" alt="Floating cards for a finished agent, an errored agent and an agent that needs permission, in a dark and a light theme">
</p>

## Alerts

| Event | Card color | On by default | Click the card to |
| --- | --- | --- | --- |
| **Agent needs permission** | warning | yes | open the agent |
| **Agent asked a question** | warning | yes | open the agent |
| **Plan ready** | warning | yes | open the agent |
| **Agent errored** | danger | yes | open the agent |
| **Agent finished** | success | no | open the agent |
| **Terminal needs input** | warning | yes | open the workspace |
| **Terminal finished** | success | no | open the workspace |

Each card shows the agent or terminal, the host, and a short preview. A terminal card shows the terminal name and its folder; a terminal with no workspace gives a card that opens nothing. In-app cards take their colors from your Paseo theme. Floating cards follow the system's light or dark mode, like other notifications, and keep the status color from your Paseo theme. Cards follow Paseo's UI font by default.

Where the alert appears:

- **Paseo focused:** an in-app card inside Paseo.
- **Paseo in the background or minimized**, depending on **When window is in background**:
  - **Floating cards** *(default)*: on Paseo Desktop for Windows and macOS, a floating card in the corner you pick (default **System default**: top right on macOS, bottom right on Windows and Linux).
    - On Windows, laid out like a Windows 11 notification with Paseo's icon in the header; clicking brings Paseo forward and opens the agent (if Windows declines to bring the window forward, the taskbar button flashes and the agent still opens).
    - On macOS, laid out like a macOS notification in Liquid Glass on macOS 26 and frosted glass on older versions; it never takes focus and shows on every Space. Clicking brings Paseo forward as a whole and opens the agent.
    - In a browser tab, or on a machine with no local daemon running Better alerts, falls back to an in-app card.
  - **System notifications**: a silent OS notification (`silent: true`) sent to the operating system's notification queue so it stacks alongside notifications from other apps without overlapping them, while Better alerts still plays your custom chime or sound file. Clicking it brings Paseo forward and opens the agent or workspace. Falls back to an in-app card if notifications are unsupported or denied.
  - **In-app only**: stays inside the app, still visible when you return to the window or tab.

## Screenshots

**Floating card** on the desktop while Paseo is in the background. Success, danger and warning cards stack in the corner you pick. Windows on the left, macOS on the right:

<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/floating-dark.png">
    <img src="assets/floating-light.png" width="420" alt="Three stacked floating cards on Windows: Completed, Errored and Needs permission">
  </picture>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/floating-macos-dark.png">
    <img src="assets/floating-macos-light.png" width="364" alt="The same three floating cards on macOS">
  </picture>
</p>

**In-app card** while Paseo is focused or in a browser tab:

<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/in-app-dark.png">
    <img src="assets/in-app-light.png" alt="An Errored card in the bottom right corner of a Paseo workspace">
  </picture>
</p>

**Settings page**, on the **General** tab:

<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/settings-dark.png">
    <img src="assets/settings-light.png" alt="The General tab of the Better alerts settings page, with alert style, floating card and test settings">
  </picture>
</p>

**Project rules** give one project its own sounds, keep its cards silent, or turn its alerts off:

<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/project-rules-dark.png">
    <img src="assets/project-rules-light.png" width="648" alt="The Projects tab with one project on custom sounds, one on cards only and one with no alerts">
  </picture>
</p>

## Install

Requires Paseo **0.18.0** or later on every connected host, with plugins enabled on the daemon (**Settings → Plugins**).

Install Better alerts on the daemon that runs on the same Windows or macOS machine as Paseo Desktop: floating cards need it there. To get floating cards on several computers, install it on each one; see [More than one host](#more-than-one-host).

```bash
paseo plugin install git:matchy233/paseo-better-alerts
```

(`paseo plugin add` is an alias for `paseo plugin install`.)

Update or remove the plugin with:

```bash
paseo plugin update paseo-better-alerts
paseo plugin remove paseo-better-alerts
```

Keep the **Alerts** row in the sidebar enabled: it tells the plugin which hosts are connected.

## Settings

Open the **Alerts** row in the sidebar, or **Better alerts** under **Settings → Plugins**. The page has four tabs: **General**, **Events**, **Providers** and **Projects**.

| Tab | Setting | Choices | Default |
| --- | --- | --- | --- |
| General | **Alert style** | Visual + sound, Visual only, Sound only, Off | Visual + sound |
| General | **Mute alerts** | on or off | off |
| General | **Skip alerts for the agent I am viewing** | on or off, agents on hosts that run Better alerts | on |
| General | **Alert for subagents** | on or off, agents started by other agents | on |
| General | **Pause when idle** | Off, 3, 5, 10, 15, 30 minutes | Off |
| General | **When window is in background** | Floating cards, System notifications, In-app only | Floating cards |
| General | **Corner** | System default, Bottom right, Top right | System default |
| General | **Dismiss after** | 3 to 30 seconds | 6 seconds |
| General | **Most cards at once** | 1 to 6 | 4 |
| General | **Font** | font name or comma-separated list, or empty to follow Paseo | Follow Paseo |
| Events | each of the seven events | on or off, plus a **Sound**: a system sound of the plugin host, or a **Sound file**: an absolute path to a WAV, MP3 or AIFF on the plugin host, up to 1 MiB | see [Alerts](#alerts); built-in chime |
| Providers | a rule for each agent provider | see [Provider and project rules](#provider-and-project-rules) | Use defaults |
| Projects | a rule for each project | see [Provider and project rules](#provider-and-project-rules) | Use defaults |

**Corner**, **Dismiss after**, **Most cards at once** and **Font** apply to floating and in-app cards. **System default** uses top right on macOS and bottom right on Windows and Linux. When **Font** is empty, cards use Paseo's UI font and fall back to the system font. Floating cards ignore CSS generic font names such as `system-ui` and `sans-serif` and fall back to the system font if no usable font name remains.

The **Sound** list offers the plugin host's system sounds: those in `/System/Library/Sounds` on macOS and the WAV files in the Windows `Media` folder. It is hidden on hosts without them. A path typed in **Sound file** shows there as **Custom file**. AIFF files must be uncompressed; they are converted to WAV on the plugin host. If a custom sound cannot load or play, the built-in chime plays instead. Each event has a **Test sound** button on **Events**, and the **Test** section on **General** has **Test in-app alert**, **Test floating alert**, and **Test system notification**.

The Command Center adds **Test floating alert** and **Toggle mute alerts**. Unmuting restores the alert style you had.

All windows share the plugin host's settings. Change them from a browser or desktop window.

### Provider and project rules

The **Providers** and **Projects** tabs list the agent providers and projects on the plugin host. Give any of them a rule:

| Rule | What its alerts do |
| --- | --- |
| **Use defaults** | follow the next layer |
| **Custom sounds** | play the system sound or sound file set for each event; an event left empty follows the next layer |
| **Cards only, no sound** | show a card without sound; with the **Sound only** alert style, nothing happens |
| **No alerts** | stay off |

- A project rule comes before a provider rule, and both come before the event's own sound.
- Provider rules cover the five agent events. Project rules cover all seven, terminals included, in every workspace and worktree of the project.
- Rules never turn on an event that is switched off.
- If an agent's details cannot be read within 1.5 seconds, its alert uses the event defaults.

## More than one host

If you use Paseo Desktop on several computers, install Better alerts on each computer's daemon, at the same version. The copies then work as one:

- **One copy sends the alerts.** In every window, the copies pick the same one automatically; you cannot choose it. Each event still alerts once, in the window used most recently (see [Limits](#limits)). Elsewhere in this README, *the plugin host* means the host whose copy sends the alerts.
- **Floating cards follow you.** The sending copy asks its own daemon to draw the card, then the other copies' daemons, so the card appears on the Windows or macOS machine where the alerting window is. If no daemon on that machine runs Better alerts, the card appears inside the app instead.
- **One set of settings.** The sending copy's settings apply. Its settings page starts with **⭐ Alerts in this window are sent from this host**. On the other hosts the page shows **📨 Alerts in this window run from another host** and an **Open active settings** button instead of the settings. The other copies copy the active settings every few seconds, so a copy that takes over alerts the same way. The **Alerts** row and **Toggle mute alerts** always change the active settings.
- **Automatic takeover.** When the sending host's daemon disconnects, or Better alerts is turned off there, another copy takes over within seconds.
- **Skipping the agent you are viewing** covers agents on every host that runs Better alerts.

If the copies cannot agree, each one alerts on its own: an alert may arrive twice, but none is lost.

## How election works

Better alerts runs a two-stage election so every event alerts at most once, on the computer you are actually using, even when several Paseo daemons and several desktop or browser windows are connected at the same time:

1. **Host copy election (daemon leader):** each daemon running Better alerts sends a deterministic rank key (a short hash of its machine name, platform, and home folder). Every window picks the copy with the lowest key as the **plugin host**; other copies stay on standby and sync its settings every few seconds.
2. **Window election (active window + optional idle timeout):** every window reports which hosts it is connected to, along with its recent activity. In Paseo Desktop, this uses OS-wide system idle time (refreshed every 5 seconds and again right before each election) so typing or moving the mouse in another app still marks that computer as active; browser windows report clicks, keypresses, and focus. When an event fires on host `H`, the plugin host picks the most recently active window connected to `H` (or the longest-connected window if none has activity yet). If **Pause when idle** is set and every eligible window has been idle at least that long, the election returns `false` so desktop alerts pause and Paseo's mobile push can take over.

```mermaid
flowchart TD
  Event["Agent or terminal event on host H"] --> HostElect{"Host copy election\n(lowest daemon rank key)"}
  HostElect -- "Standby copy" --> Sync["Stay idle & sync settings\nfrom active plugin host"]
  HostElect -- "Active plugin host\n(or no rank key -> fail open)" --> IdleSync["Refresh OS system idle time\n& report relative idleMs"]
  IdleSync --> WinElect{"Window election on plugin host\n(most recently active window\nconnected to host H)"}
  WinElect -- "Another window won" --> SkipOther["Stay silent in this window"]
  WinElect -- "This window won" --> TimeoutCheck{"Pause when idle enabled\nand winner idle >= timeout?"}
  TimeoutCheck -- "Yes" --> YieldMobile["Pause desktop/browser alert\n(Paseo mobile push can take over)"]
  TimeoutCheck -- "No (or timeout Off)" --> Rules["Apply mute, alert style, event toggle,\nfocused-agent skip, subagent toggle,\nproject -> provider -> event rules"]
  Rules -- "Suppressed" --> DoneSilent["No sound, no visual"]
  Rules -- "Allowed" --> Sound["Play custom / system sound\nor built-in chime (if enabled)"]
  Rules --> FocusCheck{"Window focused?"}
  FocusCheck -- "Yes" --> InApp["Show in-app card"]
  FocusCheck -- "No" --> BgMode{"When window is in background"}
  BgMode -- "Floating cards" --> FloatTry["Ask local or peer daemon helper\n(System default: top-right macOS,\nbottom-right Windows/Linux)"]
  FloatTry -- "Unavailable" --> InApp
  BgMode -- "System notifications" --> SysNotif["Send silent OS notification\n(joins OS queue; custom sound still plays)"]
  SysNotif -- "Denied or unsupported" --> InApp
  BgMode -- "In-app only" --> InApp
```

## Turn off Paseo's own notifications

To avoid getting every alert twice on a computer, open Paseo's **Settings → Notifications** and either turn off **Enable notifications**, or turn off these five (Paseo groups permission, question, and plan review under **Agent needs permission**):

- Agent needs permission
- Agent errored
- Agent finished
- Terminal needs input
- Terminal finished

Paseo saves these switches per device. Leave them on in the phone app: Better alerts does nothing on iOS and Android, so Paseo's own notifications are what reach your phone. If you want desktop alerts to step aside when you walk away from your computer, set **Pause when idle** (for example, `3 minutes`) on **General**; it is **Off** by default.

## Limits

- **One window alerts per event.** Of all browser and desktop windows connected to the plugin host, the one used most recently alerts, or the one connected longest if none was used. In Paseo Desktop, activity tracks OS-wide keyboard and mouse idle time (updated every 5 seconds and before each alert), so working in another app on that computer still counts as active; in browsers, activity tracks switching to, clicking, or typing in the tab. When the winning window closes, another takes over, also after the plugin host restarts. If **Pause when idle** is set and every connected window has been idle at least that long, desktop and browser alerts pause until activity resumes. Test buttons always act in the window where you press them.
- **Browsers need one click first.** A browser tab plays sounds only after you have interacted with the page once. Pressing **Test sound** counts.
- **One alert per pending permission.** Further permission requests while one is pending leave that alert unchanged.
- **Terminals on screen still alert.** Paseo does not tell plugins which terminal has focus. Skipping the focused agent only applies to agents on hosts that run Better alerts.

<details>
<summary>When alerts are inactive</summary>

- A window where the **Alerts** row has not appeared since it opened does not alert and leaves alerts to other windows. A collapsed sidebar does not count: the row stays mounted.
- If the row is hidden in **Settings → Sidebar** at app startup, alerts stay inactive until it returns.
- In workspace focus mode, while the plugin host is disconnected, or while the row is hidden later, Better alerts keeps listening to the hosts it already knows and finds new hosts when the row returns.
- After a hard load straight onto the settings page, alerts and the test buttons stay inactive until the **Alerts** row has mounted, because the app theme is not known before then.

</details>

<details>
<summary>Data the plugin handles</summary>

- Agent IDs, titles, message previews, terminal names and folders arrive from connected hosts inside Paseo.
- To apply rules and the subagent switch, Better alerts reads an agent's provider, workspace, project and parent agent from its host.
- The **Providers** and **Projects** tabs read those lists from the plugin host. A saved rule keeps the provider or project name and its sound paths in the plugin settings.
- The plugin host reads custom sound files and sends their bytes to the window that asked, which can be on another device.
- The daemon that draws a floating card passes its text and font to a local helper. On Windows it is PowerShell with WPF; it also reads your Windows preferred language list so Chinese, Japanese and Korean text uses your preferred script. On macOS it is a JavaScript for Automation script run by `osascript`, which also checks whether Paseo Desktop is running.
- On Windows, the window briefly puts a random token in its title so the helper can find it.
- When **When window is in background** is set to **System notifications**, Better alerts passes the alert title, status, host label, and preview text to your device's OS notification center via the Web Notification API.
- In Paseo Desktop, Better alerts reads the OS system idle time (seconds since the last keyboard or mouse input) to pick the active window across computers and apply **Pause when idle**.
- With several copies, each daemon sends the window a short hash of its machine name, platform and home folder, so every window picks the same copy. The copies share settings and card requests inside the window.

Nothing leaves Paseo, its local floating-card helper, or your device's OS notification center.

</details>

<details>
<summary>Phones</summary>

Better alerts does nothing in the iOS and Android apps: no Alerts row, no settings, no sounds and no cards. Paseo in a phone's browser counts as a browser window.

In Paseo 0.18 the host sends the phone a notification when no Paseo app has been used for about three minutes, also while the phone app is closed, and only for two days after the phone app last connected to the host.

</details>

## Development

```bash
npm install
npm run typecheck
npm test
npm run test:e2e
```

On Windows or macOS, check that the floating card helper starts and draws a card. On macOS, the card test needs Paseo Desktop running; without it, the check confirms that cards are declined instead:

```bash
npm run smoke:floating
```

## License

This project is licensed under the [MIT License](LICENSE).
