# Security and privacy

[Report a vulnerability privately on GitHub](https://github.com/saadkamal/opensky/security/advisories/new). Include the version, your desktop setup, steps to reproduce the problem with sample data and the likely impact. Keep keys, recordings, personal screenshots and exploit details out of public issues. Security fixes target the latest release.

## Before you let Opensky act

Opensky can click and type in apps with your desktop permissions. A model can misread a request, pick the wrong window or follow malicious instructions on a page. Opensky uses local approval checks for model actions. The app can’t determine every consequence of a shortcut or click. Keep private windows closed, watch each action and use a separate desktop with sample data when testing.

**Press Stop in the bar or tray to end the session.** You can use the tray even when the bar is hidden. Stop cancels pending work. It can’t undo a click or keystroke that already reached an app. On Omarchy, set up the [stop shortcut](docs/linux.md) before testing.

When Gemini Live pauses an action because its target changed or an approval was cancelled, it abandons the current action and keeps listening. It does not retry stale coordinates. The microphone and screen stream remain active until you press Stop.

## What leaves your computer?

| Connection | What gets sent and where |
| --- | --- |
| Built-in commands | No model call. Screenshots replace the clipboard contents. Recordings go to local files. Clipboard managers and sync services may keep copies. Stop any live session first if you want to end sharing. |
| Ollama or MonstarX Studio | Text and screenshots go to the selected local vision server. For speech, Whisper receives command audio on this computer. An exact built-in transcript runs locally without a vision call. Whisper can mishear commands. |
| MiniCPM Live | While listening, one second of audio and a screen image at a time go to Studio’s local MiniCPM server. Replies are text only. The server writes temporary media on disk. A crash or forced exit may leave files behind. |
| ChatGPT via Codex | By default, prompts, selected screenshots and voice clips go to ChatGPT through a local Codex process. With [local Whisper](docs/local.md#using-whisper-with-a-chatgpt-subscription) enabled, microphone audio stays on this computer. Exact navigation shortcuts can run locally. Other spoken requests send the transcript and a screenshot to ChatGPT. If Whisper fails, voice stops. Opensky uses a temporary thread with a desktop tool. If a new screenshot exactly matches the last image sent in the same turn, Opensky sends an unchanged-screen note with the action result and any enabled control hints. Codex manages sign-in and may keep local logs or apply its own policies. |
| OpenAI Realtime | OpenAI receives microphone audio while Opensky is listening, plus prompts and selected screen images. |
| [OpenAI-compatible API](#custom-gateways) | The server you choose receives your prompt or transcript, custom instructions, recent conversation, tool results and current screenshots. Whisper processes microphone audio locally. Exact built-in commands bypass the server. |
| Vercel AI Gateway | The model list comes from Vercel’s public catalog without credentials. Whisper transcribes speech on this computer. For model requests, Vercel and the selected upstream provider receive your text, recent conversation, tool results and a current screenshot. Exact built-in commands bypass the gateway. |
| DeepSeek API | Whisper transcribes speech on this computer. For model requests, DeepSeek receives your text, recent conversation, tool results and a current screenshot. Your key is used to list models. Exact built-in commands bypass DeepSeek. |
| OpenRouter API | OpenRouter and the providers it routes to receive text, screenshots and any voice clips. Opensky uses OpenRouter’s public catalog to list models. |
| TrustedRouter API | Opensky uses TrustedRouter’s public model catalog without credentials. For model requests, TrustedRouter and the model provider receive your prompt or transcript, custom instructions, recent conversation, tool results and current screenshots. Whisper transcribes microphone audio on this computer. Exact built-in commands bypass the gateway. |
| Gemini Live · Google AI Studio | Google receives your microphone audio and updates from your primary screen throughout a listening session. |
| Gemini Live · OpenRouter | OpenRouter and Google receive the same kinds of audio and screen updates. |

### Custom gateways

Only connect to a server you trust to see your screen and suggest desktop actions. Use HTTPS for remote servers. HTTP works on `localhost`, `127.0.0.1` and `[::1]`. Opensky rejects redirects, credentials in the URL, query strings and fragments. The URL is stored in plain text, so keep secrets out of the path too.

Enter an optional bearer key in **Settings → Connection** or set both `OPENSKY_CUSTOM_BASE_URL` and `OPENSKY_CUSTOM_API_KEY` before starting Opensky. The environment key takes precedence only at the matching API root. Opensky never borrows a key from another provider. Changing the host, port, scheme or path clears the previous saved key and turns off automatic listening. A trailing slash makes no difference.

### Local connections

Use [trusted local servers](docs/local.md). Disable Ollama cloud features and Studio network sharing for offline use. Opensky restricts these requests to IPv4 loopback, rejects redirects and checks model metadata. The checks can catch a wrong server or model. They can’t authenticate another program running under your account. Keep other users and untrusted software away from the ports. The initial model and server downloads require internet access.

### While Gemini Live is listening

**Sharing continues through silence.** A private notification or someone talking nearby can become part of the session. Opensky samples your primary screen at up to one frame per second and sends extra images with typed commands and the results of actions. In text-only mode, it sends images on demand.

### Active window controls

[Saved workflows](docs/commands.md#save-and-replay-a-workflow) store names and command templates in plain text in the app data directory. Only save templates you trust. Enter private values at replay time, and stop any live audio or video sharing first. Opensky keeps recognized workflow requests from the bar and local Whisper out of model conversations. Sensitive steps still require approval even if you have reduced prompts for model actions.

Opensky can read names, roles, locations and local identifiers for supported controls in the foreground window. These checks use macOS Accessibility, Windows UI Automation or Linux AT-SPI on X11. They exclude editable values and password fields. On Windows, a separate, bounded scan rooted only at the primary taskbar can find and validate taskbar controls; identified taskbar buttons are activated through their verified UI Automation identity, not a coordinate click. This does not broaden app scans beyond the foreground window. These checks run during requests, never as a continuous background scan. Opensky drops the map when you stop or finish a task. Screenshots still cover the primary display. On Windows, the floating control bar is excluded from screen captures and moved away if it overlaps a pointer target.

Multi-action requests run in short batches and check for progress between actions. If a close action exposes an accessible “Don't Save” or discard choice, Opensky pauses rather than choosing it. Other applications may show prompts the accessibility layer cannot recognize; watch the screen and answer those yourself.

For [numbered navigation](docs/commands.md#choose-a-control-by-number), Opensky holds the selected window's control references locally between commands for up to 20 seconds. The overlay receives only badge positions. A numbered click requires local review, including a screen preview, and consumes the list. Stop clears the list. Number commands recognized from typed input or local Whisper do not send the selection or preview to a model.

**Settings → Preferences → Share control names with the model** is off by default. Turning it on adds up to 48 control names, roles and center points to supported model requests. Screen readers may see labels you can’t see in the app, including private text. Filtering can miss sensitive names. Treat the active connection and any upstream model provider as recipients. Changing the connection resets this option. The switch does not control text already visible in screenshots, audio, or previous requests.

By default, Opensky asks for approval when a model proposes a click, text entry, screen recording, copying a screen region or most key combinations. **Allow once** authorizes one input. Cancel if the target, text or effect looks wrong. A trusted-looking label can be deceptive. Explicit built-in commands can run without a prompt. This review can’t guarantee that an app will handle an action safely.

In **Settings → Preferences → Action approval**, keep **Ask for every action** selected to review these requests. **Ask for clicks only** lets the model type, use keyboard shortcuts, record the screen and replace your clipboard without asking. **Never ask** also allows clicks. A misread request or a malicious page could trigger an action you didn’t intend.

Numbered selections always require approval. Opensky still checks for target changes, user input, repeated actions and cancellation in every mode. Changing providers or the custom API root restores **Ask for every action**. Model replies and tool results can’t change this setting.

For a request such as “point to the pause button”, Opensky can check for an exact English text match in a frame it has already shared. The text reader runs locally with bundled files. A match can reposition a visual label. It cannot trigger a click. Treat the marker as a suggestion, especially on a changing screen.

Opening Settings or pressing **Stop** ends sharing. The Google connection keeps its session resumption handle in memory. Read [Google’s data-use terms](https://ai.google.dev/gemini-api/terms) before sharing sensitive content, especially on the free tier.

### When Opensky starts

**Listen automatically on launch** is optional. If you turn it on, the microphone starts when Opensky opens. With Gemini Live or MiniCPM Live, screen sharing starts too. Turn it off under **Settings → Permissions** to prevent this on the next launch. Switching providers clears the option by default.

**Start Opensky at login** is also optional. It registers an XDG autostart entry on Linux, a login item on macOS or a Run entry on Windows, depending on your system. Opensky then starts in the tray without showing the bar. A login start never turns on the microphone or screen sharing, even when **Listen automatically on launch** is enabled; voice only starts after you open the bar and ask. Opensky records no separate copy of this setting, so **Quit Opensky** leaves the OS entry in place until you turn the option off.

## Dependency checks

Run `npm ci` and `npm run audit:deps` from a clean checkout. [CI](.github/workflows/ci.yml) runs the same checks on macOS, Windows and Linux for pull requests and pushes to `main`. It checks the package registry and SHA-512 integrity fields in the lockfile, inspects installed dependencies, runs [npm audit](https://docs.npmjs.com/cli/v11/commands/npm-audit/) including build tools and verifies registry signatures and available attestations. A moderate or higher advisory fails the check. Use `npm audit --omit=dev` to see production packages separately. Electron itself is a development dependency, so check both.

Opensky uses NSIS and ZIP for Windows. The packaging tool also declares a peer for Squirrel.Windows, which brings in an older copy of [glob](https://github.com/advisories/GHSA-c6wh-w8c3-cv3g). The project [npm configuration](.npmrc) disables automatic peer installation. `npm ls --all` reports that missing Squirrel peer. The [dependency check](scripts/check-dependencies.js) allows that specific omission and fails on other dependency problems. The [packaging check](scripts/verify-package.js) also rejects build tools such as `glob` in the desktop app.

These checks cover known npm advisories and package integrity. They cannot establish that all code is safe. They do not audit external model servers, downloaded weights or services you connect to Opensky.

## Update checks

**Check for Updates** asks GitHub for public releases. The request contains no commands, settings, API keys, screenshots or audio. GitHub receives your IP address. If you opt into daily checks, Opensky also checks shortly after launch and every 24 hours while running.

Opensky asks before downloading a package and before restarting. The updater checks the file against the SHA-512 digest in the release metadata. Mac updates also require a valid app signature. The Linux AppImage and its digest come from the same GitHub release, so this check alone cannot protect against a compromised release account.

## Where keys and settings live

- Opensky ships without provider keys. It encrypts saved keys with Electron’s `safeStorage`. On Linux, it won’t save a key if the only available backend is `basic_text`. You can also use [environment variables](README.md#choose-a-connection).
- On startup, Opensky keeps its provider credentials in the main process and removes variables ending in `_API_KEY` from the environment it passes to other apps. This leaves your shell unchanged. If an app needs its own key, launch it separately.
- Both OpenRouter connections use the same key. Removing it affects both. TrustedRouter, Vercel AI Gateway, DeepSeek, Google and OpenAI each have their own key.
- Opensky stores custom instructions and connection preferences in plain text in Electron’s user data directory. Keep secrets out of custom instructions.

## Linux permissions

On GNOME with Wayland, Opensky uses the desktop portal. GNOME asks first and shows an indicator while sharing is on. Stop ends the sharing session, and only a new command or voice session starts another. If you let GNOME remember the choice, Opensky keeps a restore token in its settings folder, readable only by your user. To paste text your keyboard layout can’t type, Opensky briefly puts it on the clipboard, then restores what was there unless you copied something new.

On Hyprland, `grim` can capture a display without a portal prompt. Input tools run as the current user. Never start Opensky as root or disable the Chromium sandbox to fix a launch failure.

The [niri and Sway experiment](docs/linux.md#niri-and-sway) accepts four commands directly from the bar and disables voice and model requests. If session detection fails, Opensky exits before loading saved listening preferences. Keyboard commands are disabled because a focus change can redirect keystrokes. Compositor replies can include window titles. Opensky checks focus locally and retains only the window and process IDs and output name. Scrolling goes to the pointer, which can be over another window. `screenshot` uses `grim` without a portal prompt and `wl-copy` to replace the clipboard. Clipboard history tools may keep the image.

See the [MIT license](LICENSE) for warranty terms.
