<h1 align="center">
  <img src="assets/icon.png" width="80" alt="Better alerts logo"><br><br>
  Better alerts
</h1>

<p align="center">
  Custom sounds and alert cards for <a href="https://paseo.sh">Paseo</a> agents and terminals across every connected host.
</p>

<p align="center">
  <a href="#install">Install</a>
  ·
  <a href="#avoid-double-alerts">Avoid double alerts</a>
  ·
  <a href="#events-and-display">Events</a>
  ·
  <a href="#settings">Settings</a>
  ·
  <a href="#how-election-works">How election works</a>
  ·
  <a href="#limits-and-privacy">Limits and privacy</a>
  ·
  <a href="#development">Development</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Paseo-%E2%89%A5%200.18.0-7253b9?style=flat-square" alt="Requires Paseo 0.18.0 or later">
  <img src="https://img.shields.io/badge/floating%20cards-Windows%20%7C%20macOS-2672af?style=flat-square" alt="Floating cards on Windows and macOS">
</p>

<p align="center">
  <img src="assets/preview.png" alt="Floating cards for a finished agent, an errored agent, and an agent that needs permission, in dark and light themes">
</p>

<details id="screenshots">
<summary>More screenshots of Windows, macOS, and in-app cards</summary>

<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/floating-dark.png">
    <img src="assets/floating-light.png" width="420" alt="Three stacked floating cards on Windows: Completed, Errored, and Needs permission">
  </picture>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/floating-macos-dark.png">
    <img src="assets/floating-macos-light.png" width="364" alt="Three stacked floating cards on macOS">
  </picture>
</p>

<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/in-app-dark.png">
    <img src="assets/in-app-light.png" alt="An Errored card in the bottom right corner of a Paseo workspace">
  </picture>
</p>

</details>

## Install

Use Paseo **0.18.0** or later on each host. Enable plugins in **Settings > Plugins**.

For floating cards, install Better alerts on the local daemon of each Windows or macOS computer you use. Keep all copies on the same version.

```bash
paseo plugin add matchy233/better-alerts
```

Or install directly from npm or GitHub:

```bash
paseo plugin install npm:paseo-better-alerts
# or
paseo plugin install git:matchy233/paseo-better-alerts
```

In GPUI, open **Alerts** in the sidebar to edit shared settings. Keep Paseo's own notifications on in GPUI. Better alerts delivers sounds and cards in Paseo Desktop (Electron) and browsers.

To check delivery in Electron or a browser, open **Alerts** in the sidebar. On **General**, click **Test** next to **Test in-app alert**. A card titled **Test alert** should appear.

<details>
<summary>Update or remove Better alerts</summary>

Run the update on each host.

```bash
paseo plugin update paseo-better-alerts
```

Run the uninstall command only on hosts where you want to remove Better alerts.

```bash
paseo plugin remove paseo-better-alerts
```

</details>

<a id="turn-off-paseos-own-notifications"></a>

## Avoid double alerts

In Electron or a browser, open **Settings > Notifications** in Paseo. Disable the events you want Better alerts to handle. Paseo groups questions and plan reviews under **Agent needs permission**. To turn off all built-in notifications, switch off **Enable notifications**.

Leave notifications on in the iOS and Android apps. Paseo handles phone notifications separately. **Pause when idle** affects only desktop and browser alerts.

<a id="alerts"></a>

## Events and display

Each card shows the agent or terminal, host, and a short preview. A terminal without a workspace opens nothing.

| Event | Card color | Default | Click opens |
| --- | --- | --- | --- |
| **Agent needs permission** | warning | on | agent |
| **Agent asked a question** | warning | on | agent |
| **Plan ready** | warning | on | agent |
| **Agent errored** | danger | on | agent |
| **Agent finished** | success | off | agent |
| **Terminal needs input** | warning | on | workspace |
| **Terminal finished** | success | off | workspace |

When Paseo has focus, cards appear in the app. For background alerts, choose a mode on **General**.

- **Floating cards** appear by default in Paseo Desktop on Windows and macOS.
- **System notifications** appear in your OS notification center. The OS notification is silent so Better alerts can play your chosen sound.
- **In-app only** keeps cards inside Paseo.

If a floating card or system notification is unavailable, the card appears in Paseo.

## Settings

Open **Alerts** in the sidebar or **Settings > Plugins > Better alerts**. All windows share settings from the [plugin host](#how-election-works).

<details>
<summary>Screenshot of the General tab with default settings</summary>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/settings-dark.png">
    <img src="assets/settings-light.png" width="770" alt="General tab with the idle timeout off, floating cards in the system default corner, and buttons to test in-app, floating, and system alerts">
  </picture>
</p>

</details>

| Setting | Choices | Default |
| --- | --- | --- |
| **Alert style** | Visual + sound, Visual only, Sound only, Off | Visual + sound |
| **Sound source** | Better alerts, Notification sounds plugin | Better alerts |
| **Mute alerts** | on, off | off |
| **Skip alerts for the agent I am viewing (this host only)** | on, off | on |
| **Alert for subagents** | on, off | on |
| **Pause when idle** | Off, 3, 5, 10, 15, or 30 minutes | Off |
| **When window is in background** | Floating cards, System notifications, In-app only | Floating cards |
| **Corner** | System default, Bottom right, Top right | System default |
| **Dismiss after** | 3, 4, 6, 8, 10, 15, or 30 seconds | 6 seconds |
| **Most cards at once** | 1 to 6 | 4 |
| **Font** | Comma-separated font names, or blank | Follow Paseo |

Card position, duration, count, and font apply to floating and in-app cards. **System default** puts cards at the top right on macOS and bottom right elsewhere.

### Custom sounds

On **Events**, turn each event on or off and choose its sound. Pick a system sound if available, pick a sound from **Notification sounds** when installed, or enter an absolute path in **Sound file**. The file must be on the plugin host. Use WAV, MP3, or uncompressed AIFF up to 1 MiB.

Click **Test sound** to check playback. If playback fails, Better alerts tries the built-in chime.

The Command Center also offers **Test floating alert** and **Toggle mute alerts**.

### Notification sounds integration

Better alerts integrates optionally with [Notification sounds](https://github.com/BenKlingner/notification-sounds) (`benklingner/notification-sounds`) on the plugin host:

- **Shared sound library:** when Notification sounds is installed on the plugin host, or when audio files exist in `$PASEO_HOME/notification-sounds` (MP3, WAV, OGG, M4A, AAC, or FLAC up to 5 MiB), Better alerts lists its bundled sounds, classic synthesized chimes, and custom library files in the **Events**, **Providers**, and **Projects** pickers.
- **Follow Notification sounds rules:** set **Sound source** on **General** to **Notification sounds plugin** to follow Notification sounds' event mappings, provider and project rules, and volume for the five agent events. Terminal events continue using Better alerts' rules, and Better alerts keeps coordinating multi-host election, idle pause, mute, and cards.
- **Avoid double sounds:** turn off **Enable sounds** inside Notification sounds, or disable the Notification sounds plugin, so only Better alerts plays audio while its sound library and mappings remain available.

### Provider and project rules

On **Providers** and **Projects**, set **Use defaults**, **Custom sounds**, **Cards only, no sound**, or **No alerts**. Under **Sound only**, **Cards only, no sound** sends no alert.

Better alerts checks the project rule first, then the provider rule, then the event sound. Provider rules cover agents. Project rules also cover terminals across all workspaces and worktrees. Rules never enable a disabled event.

<details>
<summary>Screenshot of the Projects tab with three example rules</summary>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/project-rules-dark.png">
    <img src="assets/project-rules-light.png" width="770" alt="alpha-app uses different sounds for questions and plans, beta-lib shows silent cards, and docs-site has alerts turned off">
  </picture>
</p>

</details>

<a id="more-than-one-host"></a>

## How election works

**Each window picks one plugin host. That host picks one window per event.** When you switch computers, the next alert follows you while the plugin host stays the same.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/host-roundtable.svg#still">
  <img src="docs/host-roundtable.svg" alt="Paseo host roundtable. Host B coordinates alerts for questions from Host A. Only the laptop alerts at first, then only the desktop. When B goes offline, C takes over.">
</picture>

**Why Host B?** Each daemon has a stable key. Both windows sort the three keys and pick the lowest, Host B. When Host B goes offline or disables Better alerts, Host C takes over within seconds.

**Why the laptop first?** Both windows see the question from Host A. Host B picks the laptop because you used it last. Only the laptop checks your [rules](#provider-and-project-rules). If you muted alerts, both windows stay quiet.

Copies sync settings every few seconds. On another host, click **Open active settings** to edit them. If the windows choose different plugin hosts, you may get duplicate alerts.

<details>
<summary>Activity, ties, and idle timeout</summary>

- Only windows connected to the event's host compete. **Pause when idle** skips timed-out windows. If all time out, no desktop or browser window alerts.
- Windows active in the last 15 seconds take priority. Paseo Desktop checks system activity every 5 seconds and before each election. Typing in another app counts. Browsers track focus, clicks, and keypresses in the Paseo tab.
- The most recently used Paseo window breaks a tie. If still tied and neither is active, more recent system activity wins. The first window to connect wins any remaining tie.

</details>

<a id="limits"></a>

## Limits and privacy

- **No alerts?** Enable **Alerts** in **Settings > Sidebar**. The row must appear once after you open a window. You can collapse the sidebar afterward.
- **No sound in a browser?** Click **Test sound** once to allow playback.
- **Still getting alerts for a visible terminal?** Paseo only reports which agent you are viewing. Skipping that agent requires Better alerts on its host.
- **Missing a permission alert?** While one request is pending, further requests do not trigger another alert.

<details>
<summary>Privacy and data handled</summary>

- Better alerts reads agent and terminal details, message previews, and workspace, provider, project, and parent agent information. Rules store names and sound paths.
- The plugin host reads custom sound files and sends audio bytes to the requesting window, which may be on another device.
- Opening **General** checks whether Notification sounds is available and enabled on the plugin host without sending filenames. Opening **Events**, **Providers**, or **Projects** also fetches available system sounds and Notification sounds' catalog (bundled and classic labels, plus custom audio filenames and relative subfolder paths under `$PASEO_HOME/notification-sounds`) to populate sound pickers. During playback or sound tests, the plugin host reads `$PASEO_HOME/plugin-settings/notification-sounds/sounds.json`, the installed plugin's bundled audio table, or custom files under `$PASEO_HOME/notification-sounds` strictly on the plugin host and sends only the selected audio bytes to the active window.
- Floating cards pass text and font choices to a local helper. On Windows, the helper reads your language preferences and finds the window by a temporary title token. On macOS, it checks whether Paseo Desktop is running.
- With **System notifications**, the OS notification center receives the title, status, host label, and preview.
- Paseo Desktop reads OS idle time for election and **Pause when idle**. Multi-host daemons send a short hash of hostname, platform, and home folder to elect one plugin host.

Nothing leaves Paseo, its local floating-card helper, or your OS notification center.

</details>

## Development

```bash
npm install
npm run typecheck
npm test
npm run test:e2e
```

Check floating cards on Windows or macOS. On macOS, run Paseo Desktop first, or the check confirms cards are declined.

```bash
npm run smoke:floating
```

## License

Licensed under the [MIT License](LICENSE).
