# Voice testing checklist

Automated checks cover the logic (`bun test`), the production app (`bun run smoke`) and one real voice turn through a fake microphone (`bun run smoke:voice`). They cannot judge how well a real person is heard in a real room, so these checks need a human. Fill in **Result** with ✓, ✗ or a note, and the date.

Run the app with `bun run build && bun run start`. Models must be installed (`bun run voice:models`).

## macOS

| # | Check | How | Expected | Result |
|---|---|---|---|---|
| 1 | Quiet room, built-in mic | Hold ⌥ Space, say "Turn on the kitchen lights", let go | Bars move only once the mic is live; caption shows the sentence; reply plays | ✓ 2026-12-05, user |
| 2 | Short commands | Say "Stop", "Open", "Yes", "No", "Cancel" one per hold | Each word appears as the caption (with `say` voices, "Open" and "No" were misheard as "Orbits" and "North") | done 2026-12-05, user; individual captions not recorded |
| 3 | First word not cut | Start talking the instant you press | The first word is in the caption | ✓ 2026-12-05, user |
| 4 | Last word not cut | Let go while still saying the last word | The last word is in the caption (250 ms tail) | ✓ 2026-12-05, user |
| 5 | Noisy room (music or a fan) | As 1 | Sentence still recognised; silence gives "I didn’t catch that." | |
| 6 | Wired earphones with mic | As 1 | As 1 | |
| 7 | AirPods or other Bluetooth headset | As 1, then listen to the reply | Recognised; note if the reply sounds like a phone call right after the mic closes (macOS switches the headset mode) | |
| 8 | External USB mic | As 1 | As 1 | |
| 9 | 30-second limit | Hold and talk for 35 s | Recording stops by itself at 30 s; the next single press starts a new turn | |
| 10 | Rapid presses | Tap ⌥ Space 5 times quickly, then hold and talk | Taps do nothing visible; the final hold works | |
| 11 | Interrupt the reply | Hold ⌥ Space while the reply is playing | Reply stops at once; the new turn records | |
| 12 | Panel open | Hover the pill to open the panel, then hold ⌥ Space and talk | The panel's hint line shows the transcript | |
| 13 | **Secure Input (password field)** | In Terminal choose Terminal → Secure Keyboard Entry, click in the window, then hold ⌥ Space, talk, let go; then a quick tap | Hold records and stops when you let go of Option; the quick tap records nothing | ✓ 2026-12-05, user, real keyboard: the app log shows the fallback starting twice ("the shortcut fired without a key event"), no errors |
| 14 | Sleep and wake | Close the lid for 1 min, open, unlock, hold ⌥ Space | Hold-to-talk works without restarting the app | |
| 15 | Mic unplugged mid-turn | Hold with a USB or wired mic, unplug it while talking | Caption: "I lost the microphone. Check it’s connected, then try again."; next press works | |
| 16 | Mic permission refused | System Settings → Privacy & Security → Microphone: turn off Electron (dev) or Playful AI, then hold | "I can’t hear you" and an "Open microphone settings" button in the panel that opens that page | |
| 17 | Accessibility off (toggle mode) | Needs a build with its own app identity (the dev Electron inherits the terminal's Accessibility); turn it off, start the app | Press to start, press again to stop; the panel offers "Enable hold-to-talk"; granting it switches to hold mode within a few seconds, without a restart | |
| 18 | Another app owns ⌥ Space | Start an app that uses Option + Space (for example a launcher), then Playful AI | The panel says the shortcut is taken; nothing crashes | |
| 19 | Numbers in a reply | Not reachable from the UI yet (the reply is fixed); covered by model-backed tests | — | n/a until the AI task |

## Windows (not run)

Nothing here has been run. Windows support is **not** claimed.

| # | Check | Expected | Result |
|---|---|---|---|
| W1 | `bun install`, `bun run build`, `bun run start` on Windows 11 x64 | App starts; `sherpa-onnx-win-x64` and `uiohook-napi` load | not run |
| W2 | Alt + Space | Registering it takes over Windows' window-menu shortcut in every app; decide whether a different default is needed | not run |
| W3 | Hold-to-talk | Hold mode without any permission prompt (no Accessibility on Windows) | not run |
| W4 | Microphone permission | Settings → Privacy → Microphone; "Open microphone settings" opens `ms-settings:privacy-microphone` | not run |
| W5 | Speech utility process | Parakeet and Kokoro load from `%APPDATA%\Playful AI\models` | not run |
| W6 | Packaging | `.node` and `.dll` files unpacked from `app.asar`; `node-gyp-build` shipped | not run |
