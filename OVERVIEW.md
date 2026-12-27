# Better alerts

Better alerts coordinates alert sounds and cards across all connected Paseo hosts for seven agent and terminal events. Every host running Better alerts works as one, and each event alerts once in the most recently used desktop or browser window, with an optional idle pause so Paseo mobile push can take over when you step away.

## How multi-host and multi-window election works

![Multi-host and multi-window election flow: Host B coordinates alerts for Host A, routing each alert to the most recently active window and failing over to Host C if Host B disconnects](https://cdn.jsdelivr.net/npm/paseo-better-alerts@0.4.0/assets/host-roundtable.webp)

When more than one connected host runs Better alerts, every window automatically elects the same copy as the plugin host using a stable key per daemon (it cannot be picked manually). That plugin host coordinates alerts and owns the active settings for all windows:

- **One alert per event:** among the Paseo desktop and browser windows connected to the event's host, the plugin host picks the window used most recently, or the longest-connected window if none has recent activity. In Paseo Desktop, activity uses OS-wide keyboard and mouse idle time (checked every 5 seconds and before each alert), so working in another app on that computer keeps its Paseo window active. Browser windows track switching to, clicking, or typing in the Paseo tab.
- **Automatic failover:** if the winning window closes, another window takes over, including after a plugin host restart. If the plugin host disconnects or Better alerts is disabled there, another host takes over within seconds. If copies cannot agree on one plugin host, each alerts on its own so alerts are not lost, though a duplicate may arrive.
- **Synced settings:** the plugin host's settings page displays "⭐ Alerts in this window are sent from this host". Other hosts display "📨 Alerts in this window run from another host" with an **Open active settings** button. Follower copies sync settings every few seconds so failover keeps the same configuration. The **Alerts** sidebar row and **Toggle mute alerts** always update the active settings.
- **Pause when idle:** off by default, or set to 3, 5, 10, 15, or 30 minutes on **General**. Once every connected Paseo window has been idle for that duration, desktop and browser alerts pause until activity resumes so Paseo's mobile push can take over.
- **Floating card routing:** to show a floating card, the plugin host asks its own daemon and then other copies' daemons so the card draws on the Windows or macOS computer where the winning window is. If no daemon on that computer runs Better alerts, the card appears in the app.

## Setup

- **Paseo version:** use Paseo 0.18.0 or later on every connected host.
- **Floating cards:** enable Better alerts on the local daemon of each Windows or macOS computer where you use Paseo Desktop, keeping all copies on the same version. Windows on machines without a local Better alerts daemon fall back to in-app cards.
- **Sidebar row:** keep **Alerts** enabled in **Settings > Sidebar**. You can collapse the sidebar afterward.
- **GPUI** lets you edit shared settings from **Alerts** in the sidebar. Keep Paseo's own notifications on in GPUI. Better alerts delivers sounds and cards in Paseo Desktop (Electron) and browsers.
- **Avoid double alerts** in Electron or a browser by opening Paseo's **Settings > Notifications** and turning off **Agent needs permission** (which also covers questions and plan reviews), **Agent errored**, **Agent finished**, **Terminal needs input**, and **Terminal finished**, or switching off **Enable notifications**. Leave notifications enabled in the iOS and Android apps.

## Events and display

Each alert shows the agent or terminal, the host, and a short preview. A terminal alert also shows the terminal name and its folder; a terminal with no workspace opens nothing.

| Event | Default | Click opens |
| --- | --- | --- |
| **Agent needs permission** | On | Agent |
| **Agent asked a question** | On | Agent |
| **Plan ready** | On | Agent |
| **Agent errored** | On | Agent |
| **Agent finished** | Off | Agent |
| **Terminal needs input** | On | Workspace |
| **Terminal finished** | Off | Workspace |

When Paseo is focused, cards appear inside the app. When Paseo is in the background or minimized, choose one of three display modes under **When window is in background** on **General**:

- **Floating cards** (default): in Paseo Desktop on Windows and macOS, displays a floating card laid out like the OS notifications in your chosen corner. Clicking it brings Paseo forward and opens the agent or workspace. If Windows declines to bring the window forward, the taskbar button flashes and the target still opens. On macOS the card never steals focus, and with multiple Paseo windows open macOS brings Paseo forward as a whole. Falls back to an in-app card in a browser or on a machine without a local Better alerts daemon.
- **System notifications**: sends a silent OS notification that joins the system notification queue and stacks with other apps without blocking them, while Better alerts plays your custom chime or sound file. Clicking it focuses Paseo and opens the agent or workspace. Falls back to an in-app card if notifications are unsupported or denied.
- **In-app only**: keeps cards inside Paseo, visible when you return to the window or tab.

**Corner** defaults to **System default** (top right on macOS, bottom right on Windows and Linux), or can be set to **Top right** or **Bottom right**. **Corner**, **Dismiss after** (3 to 30 seconds, default 6), **Most cards at once** (1 to 6, default 4), and **Font** (a font name or comma-separated list; empty by default to follow Paseo's UI font, falling back to the system font) apply to both floating and in-app cards.

## Settings and sounds

Open **Alerts** in the sidebar or **Settings > Plugins > Better alerts**. Settings are organized into four tabs: **General**, **Events**, **Providers**, and **Projects**.

- **General:** configure **Alert style** (Visual + sound, Visual only, Sound only, Off), **Mute alerts**, **Skip alerts for the agent I am viewing (this host only)** (on by default), **Alert for subagents** (on by default), **Pause when idle**, **Sound source**, display options, and test buttons for in-app cards, floating cards, and silent system notifications. The Command Center also provides **Test floating alert** and **Toggle mute alerts** (unmuting restores your selected alert style).
- **Events:** enable or disable each of the seven events independently and test playback. For each event, pick its built-in chime, a system sound from the plugin host (`/System/Library/Sounds` on macOS or the Windows `Media` folder), a sound from Notification sounds when available, or an absolute path to a WAV, MP3, or uncompressed AIFF file on the plugin host (up to 1 MiB). If a custom sound cannot load or play, Better alerts falls back to the built-in chime.

### Notification sounds integration

Better alerts supports optional integration with the **Notification sounds** plugin (`benklingner/notification-sounds`) on the plugin host:

- **Shared sound library:** when Notification sounds is installed on the plugin host, or when audio files exist in `$PASEO_HOME/notification-sounds` (MP3, WAV, OGG, M4A, AAC, or FLAC up to 5 MiB), Better alerts lists and plays its bundled sounds, classic synthesized chimes, and custom library files alongside system sounds and custom file paths in **Events**, **Providers**, and **Projects**.
- **Follow Notification sounds rules:** on **General**, setting **Sound source** to **Notification sounds plugin** makes Better alerts follow that plugin's event mappings, provider and project rules, and volume for the five agent events. Terminal events continue using Better alerts' own rules. Better alerts still controls multi-host election, idle pause, mute, and cards.
- **Avoid double sounds:** turn off **Enable sounds** inside Notification sounds, or disable the Notification sounds plugin, to prevent both plugins from playing audio while keeping its sound library available to Better alerts.

### Provider and project rules

The **Providers** and **Projects** tabs list the agent providers and projects on the plugin host. Each entry can be set to **Use defaults**, **Custom sounds**, **Cards only, no sound**, or **No alerts**.

- Under **Sound only**, a **Cards only, no sound** rule produces no alert.
- Resolution order is project rule, then provider rule, then the event's own sound. An empty event slot falls through to the next layer.
- Provider rules apply to the five agent events. Project rules apply to all seven events, including terminals across every workspace and worktree of the project.
- Rules never enable an event that is turned off. If an agent's details cannot be read within 1.5 seconds, its alert uses the event defaults.

## Data and limits

### Data handled

- **Paseo events and rules:** agent IDs, titles, message previews, terminal names, and folders arrive from connected hosts inside Paseo. To apply rules and the subagent toggle, Better alerts reads an agent's provider, workspace, project, and parent agent from its host. Saved rules store provider or project names and sound paths in plugin settings.
- **Custom audio:** the plugin host daemon reads configured custom sound files and sends audio bytes to the active window, which may be on another device.
- **Notification sounds data boundary:** opening **General** checks Notification sounds' availability and enabled status on the plugin host without sending filenames. Opening **Events**, **Providers**, or **Projects** also queries the plugin host for available system sounds and Notification sounds' catalog (bundled and classic sound labels, plus custom audio filenames and relative subfolder paths under `$PASEO_HOME/notification-sounds`) to populate sound pickers. When playing or testing a sound, the plugin host reads Notification sounds' local settings (`$PASEO_HOME/plugin-settings/notification-sounds/sounds.json`), bundled audio table, or custom audio files strictly on the plugin host and sends only the selected audio bytes to the active window.
- **Floating card helpers:** on Windows, the local daemon runs a PowerShell helper script (with execution policy bypassed for that process) and passes the card text and font; the helper reads the Windows preferred language list for Chinese, Japanese, and Korean script selection, and the client briefly puts a random token in the window title so the helper can locate the window. On macOS, the local daemon runs a local JavaScript for Automation script through `osascript`, passes the card text and font, and checks whether Paseo Desktop is running.
- **System notifications:** when **System notifications** is selected, Better alerts sends the alert title, status, host label, and preview text to your device's OS notification center via the Web Notification API.
- **Idle time and multi-host election:** in Paseo Desktop, Better alerts reads OS system idle time (seconds since last keyboard or mouse input) for single-window election and **Pause when idle**. Across multiple hosts, each daemon sends a short hash of its machine name, platform, and home folder so every window elects the same plugin host; copies share settings and floating-card requests inside the window.

Better alerts sends this data only within Paseo, to its local floating-card helper, or to your device's OS notification center.

### Limits

- **Alerts sidebar row:** keep the **Alerts** row enabled in **Settings > Sidebar**. It supplies the connected host list and stays mounted while the sidebar is collapsed. A window where the **Alerts** row has not mounted since opening does not alert and leaves alerts to other windows. In workspace focus mode, while the plugin host is disconnected, or if the row is hidden later, Better alerts keeps listening to known hosts and discovers new ones when the row returns. If hidden at startup, or after a hard load straight onto the settings page before the row mounts, alerts and test buttons stay inactive until the row appears because the app theme is not known yet.
- **Browser audio:** in a browser, interact with the page once (clicking **Test sound** counts) before audio can play.
- **Test buttons:** test buttons always run in the window where you press them.
- **Focus suppression:** **Skip alerts for the agent I am viewing (this host only)** applies to agents on hosts running Better alerts. Terminal alerts are not skipped while a terminal is visible because Paseo does not report which terminal is focused.
- **Concurrent permission requests:** Paseo triggers one alert for the first pending permission request; additional requests while one is still pending leave that alert unchanged.
- **iOS and Android apps:** Better alerts does nothing in the native iOS and Android apps (no Alerts row, settings, sounds, or cards). Paseo's own notifications keep working there; leave them enabled on your phone while turning them off on computers. In Paseo 0.18, the host sends phone notifications when no Paseo app has been used for about three minutes, including while the phone app is closed, for up to two days after the phone app last connected. Paseo in a mobile browser counts as a browser window. Manage Better alerts settings from a desktop or browser window.
