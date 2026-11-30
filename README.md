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
  <a href="#turn-off-paseos-own-notifications">Avoid double alerts</a>
  ·
  <a href="#limits">Limits</a>
  ·
  <a href="#license">License</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Paseo-%E2%89%A5%200.18.0-7253b9?style=flat-square" alt="Paseo 0.18.0 or later">
  <img src="https://img.shields.io/badge/floating%20cards-Windows-2672af?style=flat-square" alt="Floating cards on Windows">
</p>

<p align="center">
  A chime and a card for the same five events Paseo notifies about,<br>
  from every host Paseo is connected to.<br>
  In the app while Paseo is focused, as a <b>floating card</b> on Windows while it is in the background.
</p>

<p align="center">
  <img src="assets/preview.png" alt="Floating cards for a finished agent, an errored agent and an agent that needs permission, in a dark and a light theme">
</p>

## Alerts

| Event | Card color | On by default | Click the card to |
| --- | --- | --- | --- |
| **Agent needs permission** | warning | yes | open the agent |
| **Agent errored** | danger | yes | open the agent |
| **Agent finished** | success | no | open the agent |
| **Terminal needs input** | warning | yes | open the workspace |
| **Terminal finished** | success | no | open the workspace |

Each card shows the agent or terminal, the host, and a short preview. A terminal card shows the terminal name and its folder; a terminal with no workspace gives a card that opens nothing. Card colors follow your Paseo theme.

Where the card appears:

- **Paseo focused:** inside the app.
- **Paseo Desktop on Windows, in the background or minimized:** a floating card in a corner of the screen. Clicking it brings Paseo forward and opens the agent. If Windows declines to bring the window forward, the taskbar button flashes and the agent still opens.
- **Browser tab in the background:** inside the app, still visible when you return to the tab.

## Screenshots

**Floating card** on the Windows desktop while Paseo is in the background. Success, danger and warning cards stack in the corner you pick:

<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/floating-dark.png">
    <img src="assets/floating-light.png" width="420" alt="Three stacked floating cards: Completed, Errored and Needs permission">
  </picture>
</p>

**In-app card** while Paseo is focused or in a browser tab:

<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/in-app-dark.png">
    <img src="assets/in-app-light.png" alt="A Completed card in the bottom right corner of a Paseo workspace">
  </picture>
</p>

**Settings → Better alerts:**

<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/settings-dark.png">
    <img src="assets/settings-light.png" alt="The Better alerts settings page with alert style, floating card and per-event settings">
  </picture>
</p>

## Install

Requires Paseo **0.18.0** or later on every connected host, with plugins enabled on the daemon (**Settings → Plugins**).

Install Better alerts on **one** host. For floating cards, pick the daemon that runs on the same Windows machine as Paseo Desktop. A second install on another host gives a second set of alerts.

```bash
paseo plugin install path/to/paseo-better-alerts
```

(`paseo plugin add` is an alias for `paseo plugin install`.)

Update or remove the plugin with:

```bash
paseo plugin update paseo-better-alerts
paseo plugin remove paseo-better-alerts
```

Keep the **Alerts** row in the sidebar enabled: it tells the plugin which hosts are connected.

## Settings

Open **Settings → Better alerts**.

| Section | Setting | Choices | Default |
| --- | --- | --- | --- |
| Alerts | **Alert style** | Visual + sound, Visual only, Sound only, Off | Visual + sound |
| Alerts | **Mute alerts** | on or off | off |
| Alerts | **Skip alerts for the agent I am viewing** | on or off, agents on the plugin host only | on |
| Floating cards | **Show floating cards** | on or off | on |
| Floating cards | **Corner** | Bottom right, Top right | Bottom right |
| Floating cards | **Dismiss after** | 3 to 30 seconds | 6 seconds |
| Floating cards | **Most cards at once** | 1 to 6 | 4 |
| Events | each of the five events | on or off, plus a **Sound file**: an absolute path to a WAV or MP3 on the plugin host, up to 1 MiB | see [Alerts](#alerts); built-in chime |

If a custom sound cannot load or play, the built-in chime plays instead. Each event has a **Test sound** button, and the **Test** section shows an in-app card and a floating card.

The Command Center adds **Test floating alert** and **Toggle mute alerts**. Unmuting restores the alert style you had.

All windows connected to the plugin host share these settings. Change them from a browser or desktop window.

## Turn off Paseo's own notifications

To avoid getting every alert twice on a computer, open Paseo's **Settings → Notifications** and either turn off **Enable notifications**, or turn off these five:

- Agent needs permission
- Agent errored
- Agent finished
- Terminal needs input
- Terminal finished

Paseo saves these switches per device. Leave them on in the phone app: Better alerts does nothing on iOS and Android, so Paseo's own notifications are what reach your phone.

## Limits

- **One window alerts per event.** Of all browser and desktop windows connected to the plugin host, the one used most recently alerts, or the one connected longest if none was used. When it closes, another takes over, also after the plugin host restarts. The plugin cannot tell computers apart, so the alerting window can be on another computer. Test buttons always act in the window where you press them.
- **Browsers need one click first.** A browser tab plays sounds only after you have interacted with the page once. Pressing **Test sound** counts.
- **One alert per pending permission.** Further permission requests while one is pending leave that alert unchanged.
- **Terminals on screen still alert.** Paseo does not tell plugins which terminal has focus. Skipping the focused agent only applies to agents on the plugin host.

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
- The plugin host reads custom sound files and sends their bytes to the window that asked, which can be on another device.
- The plugin host passes card text to a local Windows helper (PowerShell with WPF) that draws floating cards.
- The window briefly puts a random token in its title so the helper can find it.

Nothing leaves Paseo and its local helper.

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
```

On Windows, check that the floating card helper starts and draws a card:

```bash
npm run smoke:floating
```

## License

This project is licensed under the [MIT License](LICENSE).
