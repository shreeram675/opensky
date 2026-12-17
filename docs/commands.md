[← Opensky](../README.md) · [Language guides](languages/README.md) · [Local voice setup](local.md#add-voice-with-whisper)

# Local desktop commands

For a first test, choose **Skip for now**, type `label Hello` in the bar and press Enter. A label appears for a few seconds. You can do this without an account, API key or installed model.

Try the following in an empty browser window. Submit each line separately.

```text
open a new tab
zoom in
reset zoom
open downloads
```

[Opensky 0.8.0](../README.md#download) includes [numbered navigation](#choose-a-control-by-number) and [saved workflows](#save-and-replay-a-workflow). Both work with typed commands or local Whisper on supported connections.

## What runs locally?

- **Typed commands.** Opensky checks the whole phrase before asking a model. Matching commands run directly. For a strict offline test, use **Skip for now** with no provider configured. With a provider connected, a phrase that doesn't match can go to the model. Use **Stop** to end any live sharing session first.
- **Voice with local Whisper.** With Ollama, MonstarX Studio, Vercel AI Gateway, DeepSeek, TrustedRouter or an OpenAI-compatible API, Opensky checks the local transcript before requesting a screenshot or asking the vision model. Other requests go to the selected model or gateway. Check [Whisper setup](local.md#add-voice-with-whisper) for supported languages.
- **ChatGPT with local Whisper.** [Opensky 0.8.0](fast-voice.md) handles exact scrolls, opening known apps and folders, and common navigation shortcuts locally. Try “go to the next tab” or “zoom in”. Recognized numbered selections and workflow requests stay local too. For requests that need ChatGPT, Opensky sends the transcript and a screenshot.
- **Other voice connections** process audio through the selected connection. Gemini Live and MiniCPM Live keep receiving audio and screen updates during a session. The latter runs locally. [Privacy details](../SECURITY.md)

Spoken English can include “Hey Opensky”, “Can you”, “Could you” and “please”. For example, try “Hey Opensky, can you open Chrome?” The greeting is optional. It won't turn the microphone on. For other languages, see the [exact local phrases](../app/phrases.json) or choose a [translated README](languages/README.md).

For a task with several actions, describe the desired end state, such as **close all browser tabs**. Gemini Live first gives a concise numbered plan, then works through one subtask per desktop call, checks the fresh screen after each and continues until the task is complete. If it sends multiple calls together, Opensky runs none and asks the model to correct the batch. If an accessible save/discard prompt appears while closing, Opensky pauses for your choice instead of deciding for you.

During Gemini Live, say **“stop”** or **“cancel”** to stop the current task while keeping the microphone session open. Say **“after this task, …”** to queue another request. To interrupt with a new task, say **“Opensky, …”**; choose **Stop current and switch**, **Queue after current task** or **Ignore and continue** in the control panel. Speech not addressed to Opensky is not interpreted as a task switch or queue request. The bar’s **Stop** button still ends live sharing.

## Save and replay a workflow

Type each line separately in the bar. The first line saves the definition without running it. Bring the browser window you want to search to the front before running the second line.

```text
save workflow find-text ["find on page","type {{query}}"]
run workflow find-text with ferry tickets
list workflows
delete workflow find-text
```

With local Whisper transcription you can also say “Hey Opensky, could you run workflow find text with ferry tickets?” or “List workflows”. Use the bar to save and delete workflows. Pick a name of up to 48 letters, numbers or hyphens, starting with a letter. Spaces become hyphens. Delete a workflow before reusing its name.

The definition is a JSON array of up to eight local commands. For typing, use a named input like `type {{query}}`. Values stay literal, even if they sound like commands. Supply one value after `with` or pass a JSON object for multiple inputs.

```text
save workflow select-view ["wait for {{section}}","click {{section}}","expect {{heading}}"]
run workflow select-view {"section":"Reports","heading":"Overview"}
```

- `wait` pauses for 400 ms. `wait for` looks for a uniquely named accessible control for about four seconds. `expect` checks once.
- `click Reports` looks up the control again before the click. Consecutive conditions and the next action must match the same active window. These checks use accessibility data. If the app or desktop does not expose a matching control, replay pauses.
- Clicks, typing, most keyboard shortcuts, recording and copying screen regions require approval even if you’ve reduced prompts for model actions. Press Escape or Stop to interrupt. A failed check skips the remaining steps. Completed steps stay in effect.
- The limited local mode for niri and Sway does not support workflows.

Opensky stores names and step templates as plain text in `workflows.json` in its app data directory. Keep private text out of names and literal labels. The file excludes runtime inputs, audio and screen images. Opensky handles recognized typed and local Whisper workflow commands on your computer, including requests for missing workflows. Other voice connections may already be sharing audio and video, so stop live sharing before entering private information.

## Open an app or a folder

| Type | Result |
| --- | --- |
| `open browser` · `open chrome` · `open files` | Launch the configured browser, Chrome or the file manager. Linux uses Chromium for `open chrome`. |
| `open calculator` · `open calendar` · `open notes` | Open the corresponding app if installed. See the [Mac and Windows list](../app/commands.js) or [Linux list](../app/linux.js). |
| `open safari` · `open finder` · `open up the calculator app` | Common names such as Safari, Finder, File Explorer, Google Chrome and System Settings map to the entries above. `open up` and a trailing `app` are optional. |
| `open edge` · `open word` · `open excel` · `open vs code` | On Windows, Opensky looks in the standard install folders for Edge, Office 16 or Microsoft 365, and VS Code. |
| `open whatsapp` · `open teams` | On Windows, Opensky opens the packaged version registered for your account. |
| `open downloads` · `open my pictures folder` | Open a standard folder in the system file manager. Desktop, Documents and Videos also work. The command accepts only these five folder names. |

## Move around

| Type | What happens |
| --- | --- |
| `scroll down` · `scroll up 400` | Scroll under the pointer. The default amount is 600. Accepts integers up to 3000. Actual distance depends on the system. |
| `scroll down a bit` · `scroll up a little` | A smaller scroll of 200. |
| `a little more` · `a bit more` | Scroll another 200 in the same direction within 15 seconds of a successful local scroll. An intervening command or **Stop** clears the direction. |
| `再滚动一点` · `再滾動一點` · `再捲動一點` | The same follow-up works with **Language** set to Automatic or Chinese. Try `向下滚动`, then `再滚动一点`. |
| `scroll to the top` · `scroll to the bottom` | Jump to the beginning or end in the focused app. |
| `page up` · `page down` · `press the left arrow key` | Send a page key or any of the four arrows. ChatGPT with local Whisper can send a single arrow key without taking a screenshot. |
| `按向左键` · `按下向右鍵` | Set **Language** to Automatic or Chinese to send one arrow key. Use 左, 右, 上 or 下 in either script. |
| `click` · `double click` · `right click` | Click at the current pointer. Place the pointer first, then submit with Enter. |
| `switch apps` | Send Command+Tab on Mac or Alt+Tab on Windows and Linux. |

## Work in a browser

| Type | What happens |
| --- | --- |
| `new tab` · `reopen closed tab` | Open a tab or restore the most recently closed one. |
| `next tab` · `previous tab` · `switch to tab 3` · `last tab` | Change tabs. Numbers 1–8 select a position. Most browsers use 9 for the last tab. |
| `go back` · `go forward` | Use the browser history. |
| `address bar` · `find on page` | Focus the location field or search within the page. |
| `zoom in` · `zoom out` · `reset zoom` | Change the page scale or return to the default. |

## Work with text

Focus a scratch document before testing. Commands use the active application's keyboard shortcuts, so a browser can interpret `underline the selection` differently from a word processor.

| Type | What happens |
| --- | --- |
| `start of line` · `end of line` | Move the caret. |
| `select previous word` · `select next word` | Extend the selection by a word. |
| `select to the start of the line` · `select to the end of the line` | Select from the cursor to the chosen end. |
| `select all` · `copy selection` | Select everything or copy the selection to the clipboard. |
| `bold the selection` · `italicize the selection` · `underline the selection` | Toggle formatting in a compatible editor. |
| `type Hello, world!` | Type the text after the first space. Start the command with `type` to preserve its content. |
| `press primary+a` | Send Command+A on Mac or Ctrl+A on Windows and Linux. Other modifiers include `ctrl`, `alt`, `shift` and `meta`. |

## Gamepads and pointer drift

If Opensky says “Paused · You took control” while your hands are off the stick, open **Settings → Preferences → Pointer tolerance**. Changes apply immediately, even if you skipped connection setup. This setting is available in [Opensky 0.8.0](../README.md#download) on all three desktops.

| Setting | When to use it |
| --- | --- |
| Sensitive | The original behavior on Mac and Linux. Pauses beyond 5 logical pixels during actions or 6 while waiting for a model. |
| Standard | The Windows default. Allows up to 10 logical pixels of movement. |
| Controller | Allows up to 16 logical pixels during an action. While waiting for a model, it also follows slow drift up to 25 pixels per second, with a hard stop beyond 64 pixels from the starting point. |

On Windows, a small residual pointer offset within the selected tolerance no longer pauses an action; the click uses the cursor's measured position. Larger movement and user takeover checks still apply.

Try `scroll down` on a long page with the stick at rest. Then try a voice command. A larger movement or focusing the bar still pauses work. Use **Stop** in the tray to end a session. Windows ignores gamepad button states when checking for typing. If a controller profile holds down a keyboard key, that still counts as keyboard input.

## Capture the screen

| Type | Result |
| --- | --- |
| `label Look here` | Show a temporary overlay. The text after `label` is literal. |
| `screenshot` · `take a screenshot` | Copy a primary-screen image to the clipboard, replacing the previous contents. |
| `record 3` | Save a silent WebM to Movies or Videos. Choose 1–15 seconds. |

If input goes to the wrong window, use **Stop**, refocus the app and try a single shortcut. Check **Settings → Permissions** for screen capture and desktop control. On Windows, keep the target at normal privileges. On Linux, check [desktop tools and Hyprland bindings](linux.md).

[All supported phrases](../app/shortcuts.js) · [Matching and limits](../app/commands.js) · [Tests](../test/shortcuts.test.js)

## Choose a control by number

Try this in a window with several buttons on your primary display. Type the commands or say them with [local Whisper](local.md#add-voice-with-whisper) on a supported connection. Stop other live voice sessions first. Typed commands work without a model.

1. Enter `show numbers`. Opensky numbers up to 48 named controls in the active window for 20 seconds. It skips ambiguous targets and badges that would overlap.
2. Enter `click 2` or say “click number two”. Check the number, name and picture in the review panel. Choose **Allow once** or use the keyboard shortcut shown there. **Cancel** dismisses the request.
3. Use `hide numbers` to dismiss the badges without selecting anything. A selection uses up the list. If the window changes or a number expires, use `show numbers` again.

With **Language** set to Automatic or Chinese, try `显示编号`, then `点击编号 2` or `隐藏编号`. In Traditional Chinese, use `顯示編號`, then `點擊編號二` or `隱藏編號`. Include `编号` or `編號` when selecting a control. Both scripts accept digits or Chinese numerals from 1 to 48.

Numbering uses the [same desktop support as local pointing](#how-opensky-checks-a-target). On Linux it requires X11 at normal display scaling. GNOME Wayland and Hyprland do not support numbering. The review needs screen capture access. Recognized number commands stay local, including a selection that cannot be verified. Whisper can mishear a number, so always check the preview.

## How Opensky checks a target

Open a window with a visible Search button and type **point to the Search button**. If Opensky finds a single matching control and can verify its location, it marks it locally. An exact match also works with local Whisper on supported connections. If the lookup fails, your configured model can still receive a screenshot to help locate it. Use **Stop** first to end any live stream.

With **Language** set to Automatic or Chinese, try **指出静音按钮** for a button named **静音**, or **指出靜音按鈕** for **靜音**. The name must match the button's accessibility label. If the local lookup fails, Ollama and Studio can return coordinates for a marker. Opensky rejects click instructions from these models for a pointing request.

- **Mac** uses Accessibility. Make sure Opensky is enabled in **Privacy & Security → Accessibility**.
- **Windows** uses the built-in Windows PowerShell and UI Automation. Primary-taskbar controls use a separate taskbar-only scan and identified taskbar buttons activate through their verified UI Automation target rather than a coordinate click; app controls remain scoped to the foreground window. Restricted systems, elevated windows and slow applications can prevent a match.
- **Linux** uses AT-SPI on X11 at normal display scaling. It needs system Python 3 with the D-Bus and Xlib modules. On Debian or Ubuntu the packages are `python3-dbus` and `python3-xlib`. Hyprland keeps the existing screenshot and pointer path.

When the model targets the center of a supported button in the active window, Opensky can invoke the button directly. By default it asks for approval first. The pointer stays where you left it. Changing windows or moving a control can cancel the action. Windows taskbar buttons use the same verified activation path when the desktop exposes them. This does not let Opensky drive an unrelated app in the background.

### Reviewing an action

If a review appears, check the proposed input and the active app. **Allow once** applies to that action alone. The keyboard shortcut on the panel works only while it is visible. **Cancel**, **Stop** or waiting for the panel to close cancels the proposed action. On desktops that support global shortcuts, **Esc** cancels too. After a target-change safety pause, Gemini Live keeps listening but abandons the action; it never retries stale coordinates. After an uncertain native button press, Opensky stops to avoid clicking twice.

In **Settings → Preferences → Action approval**, the default is **Ask for every action**. With **Ask for clicks only**, the model can type, use shortcuts, record the screen and replace clipboard contents without asking. **Never ask** also lets it click. [Read the risks](../SECURITY.md) before reducing approval.

Numbered selections always require approval. Switching providers or changing the custom API root restores the default. Opensky still checks the target and pauses if you take control or an action has no visible effect.

After an input that should affect the screen, Opensky checks for a visible response. For a click with coordinates it checks the area around the click, so an animation elsewhere doesn't count as feedback. If that area stays the same after a second sample, Opensky skips dependent steps and asks the model to inspect the new image. The click may have worked elsewhere on the screen. A changed image alone cannot prove that a payment, save or other operation succeeded. Check the result in the app.

**Share control names with the model** in **Settings → Preferences** is optional. It can help distinguish similar targets. Check [what gets shared](../SECURITY.md#active-window-controls) before turning it on.
