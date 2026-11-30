<p align="center">
  <img src="https://files.catbox.moe/bmtmug.png" alt="Apex MD — WhatsApp multi-device bot" width="100%">
</p>

<p align="center">
  <a href="https://github.com/Tennor-modz/trashcore-system/stargazers"><img alt="Stars" src="https://img.shields.io/github/stars/Tennor-modz/trashcore-system?style=flat-square&color=ff6a2b"></a>
  <a href="https://github.com/Tennor-modz/trashcore-system/forks"><img alt="Forks" src="https://img.shields.io/github/forks/Tennor-modz/trashcore-system?style=flat-square&color=3d9bfd"></a>
  <a href="https://github.com/Tennor-modz/trashcore-system/watchers"><img alt="Watchers" src="https://img.shields.io/github/watchers/Tennor-modz/trashcore-system?style=flat-square&color=9b7dff"></a>
  <a href="https://github.com/Tennor-modz"><img alt="Followers" src="https://img.shields.io/github/followers/Tennor-modz?style=flat-square&color=6ee7a8"></a>
  <a href="https://github.com/Tennor-modz/trashcore-system"><img alt="Repo size" src="https://img.shields.io/github/repo-size/Tennor-modz/trashcore-system?style=flat-square&color=8b97a8"></a>
  <a href="https://github.com/Tennor-modz/trashcore-system/commits/main"><img alt="Maintained" src="https://img.shields.io/badge/maintained-yes-2ea44f?style=flat-square"></a>
</p>

<p align="center">
  <b>A WhatsApp bot on Baileys — multi-device, plugin driven, no panel required.</b><br>
  <sub>Node.js 18+ · pairing-code login · one-click deploy</sub>
</p>

<p align="center">
  <a href="https://botforge.drextrash.online/new?template=apex-md"><img alt="Deploy to BotForge" src="https://img.shields.io/badge/Deploy%20to-BotForge-ff6a2b?style=for-the-badge&logo=rocket&logoColor=white"></a>
  &nbsp;
  <a href="https://pairing.drexapp.space"><img alt="Get a pairing code" src="https://img.shields.io/badge/Get%20a-pairing%20code-12876a?style=for-the-badge&logo=whatsapp&logoColor=white"></a>
</p>

<p align="center">
  <sub><a href="https://heroku.com/deploy?template=https://github.com/Tennor-modz/trashcore-system">Heroku</a> ·
  <a href="https://github.com/Tennor-modz/trashcore-system/archive/refs/heads/main.zip">Download ZIP</a> for Pterodactyl, Railway or your own VPS</sub>
</p>

---

## What it is

Apex MD runs your WhatsApp account as a bot: it connects over the multi-device (Baileys)
socket, so there is no QR hunt inside a panel and no browser session to keep alive. Drop it
on a host, pair once with the number, and the plugins do the rest.

```
node index.js          # reads config, pairs, connects
```

## Deploy

Pick whichever host you already have. All three read the same `app.json`, so the config vars
below are the only thing you need to fill in.

| Option | Good for | Notes |
| :-- | :-- | :-- |
| **[BotForge](https://botforge.drextrash.online/new?template=apex-md)** | fastest path, nothing to install | managed container, 128 MB free tier, live build logs, config vars preloaded from `app.json` |
| **[Heroku](https://heroku.com/deploy?template=https://github.com/Tennor-modz/trashcore-system)** | you already live in Heroku | free dyno sleeps after 30 min idle |
| **[ZIP](https://github.com/Tennor-modz/trashcore-system/archive/refs/heads/main.zip)** | Pterodactyl, Railway, a VPS | needs Node 18+ and `npm install` |

Whichever you choose, the bot has to stay awake while it is paired — a sleeping dyno or a
paused container drops the WhatsApp socket and you will have to pair again.

## Configuration

Every value lives in the environment, and the same keys are declared in
[`app.json`](app.json) so hosts can prompt for them.

| Variable | Required | What it does |
| :-- | :--: | :-- |
| `OWNER_NUMBERS` | **yes** | Comma-separated owner numbers in international format, no `+` — e.g. `254712345678,254798765432` |
| `SESSION_ID` | **yes** | Session string: either the `apexmd~…` blob exported by the bot, or a short `APEX-MD-XXX` code claimed from the pairing site |
| `PREFIX` | no | Command prefix. Defaults to `.` — `/`, `!` and `#` work too |
| `SESSION_API` | no | Base URL of the pairing service used to claim short session codes. Defaults to the public one |
| `PLUGIN_SOURCE_URL` | no | Base URL of the plugin manager. Leave blank to use the bundled plugin store |
| `PLUGIN_API_KEY` | no | Key for that plugin service, only if it wants one |

## Pairing

1. Open **[pairing.drexapp.space](https://pairing.drexapp.space)**.
2. Enter the WhatsApp number the bot should run on, with the country code and no `+`.
3. Copy the short code it gives you (`APEX-MD-XXXXX`).
4. Paste it into `SESSION_ID` and restart the app.

A device shows up under **WhatsApp → Linked devices**. If the bot later logs out, the code is
dead — claim a fresh one and update `SESSION_ID`.

## Features

- **Multi-device** through Baileys, so the phone can go offline while the bot stays connected.
- **Plugin architecture** — commands live in `bot/` and `library/`, and `pluginInstaller.js`
  can pull more from a remote source at runtime.
- **Plugin store** (`pluginStore.js`) to browse, install and remove plugins without editing files.
- **Session guard** (`session-guard.js`) keeps an eye on the socket and reconnects instead of
  dying silently.
- **Owner controls** — every destructive command is gated on `OWNER_NUMBERS`.
- **SQLite storage** (`database.js`) for settings, warnings and per-chat state.

## Project layout

```
index.js            entry point — config, socket, event wiring
config.js           reads the environment into one config object
command.js          command registry and dispatch
bot/ library/       plugins and shared helpers
pluginStore.js      browse / install plugins
pluginInstaller.js  remote plugin installs
session-guard.js    connection watchdog
database/           SQLite data
```

## Troubleshooting

| Symptom | Fix |
| :-- | :-- |
| `SESSION_ID` rejected | Claim a new code — old codes expire once used or after logout |
| Bot connects then goes quiet | The host is sleeping or paused; keep the process running |
| Owner commands ignored | `OWNER_NUMBERS` must match the sender, digits only, no `+` or spaces |
| Plugins missing | Run the installer again, or check `PLUGIN_SOURCE_URL` |

## Credits

Built and maintained by **[Tennor-modz](https://github.com/Tennor-modz)** on top of
[Baileys](https://github.com/WhiskeySockets/Baileys). Issues and pull requests are welcome —
if this saved you an afternoon, a ⭐ helps other people find it.
