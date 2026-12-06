---
name: Playful AI
description: A quiet agent that lives in the MacBook notch, not a window.
colors:
  hardware-black: "#000000"
  raised-black: "#1c1c1e"
  eye-white: "#f5f5f3"
  muted-ink: "rgb(245 245 243 / 0.6)"
  dim-ink: "rgb(245 245 243 / 0.42)"
  voice-lavender: "#bfb3f3"
typography:
  body:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"SF Pro Text\", \"Segoe UI Variable Text\", \"Segoe UI\", system-ui, sans-serif"
    fontSize: "13px"
  label:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"SF Pro Text\", \"Segoe UI Variable Text\", \"Segoe UI\", system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 500
  caption:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"SF Pro Text\", \"Segoe UI Variable Text\", \"Segoe UI\", system-ui, sans-serif"
    fontSize: "12px"
    lineHeight: "18px"
  voice-caption:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"SF Pro Text\", \"Segoe UI Variable Text\", \"Segoe UI\", system-ui, sans-serif"
    fontSize: "13px"
    lineHeight: "18px"
rounded:
  eye: "3px"
  notch-flare: "6px"
  notch-bottom: "9px"
  field: "10px"
  keycap: "5px"
  bar: "1px"
  ring: "50%"
spacing:
  eye-gap: "4px"
  ear-centre: "22px"
  panel-inset: "14px"
  text-inset: "26px"
  line-gap: "6px"
components:
  island:
    backgroundColor: "{colors.hardware-black}"
    rounded: "{rounded.notch-bottom}"
    width: "260px"
    height: "32px"
  island-caption:
    backgroundColor: "{colors.hardware-black}"
    rounded: "{rounded.notch-bottom}"
    width: "340px"
    height: "84px"
  island-open:
    backgroundColor: "{colors.hardware-black}"
    rounded: "{rounded.notch-bottom}"
    width: "340px"
    height: "84px"
  island-open-line:
    backgroundColor: "{colors.hardware-black}"
    rounded: "{rounded.notch-bottom}"
    width: "340px"
    height: "106px"
  eye:
    backgroundColor: "{colors.eye-white}"
    rounded: "{rounded.eye}"
    width: "6px"
    height: "10px"
  fault-mark:
    borderColor: "{colors.muted-ink}"
    borderWidth: "1.5px"
    rounded: "{rounded.ring}"
    size: "7px"
  voice-waveform:
    backgroundColor: "{colors.voice-lavender}"
    rounded: "{rounded.bar}"
    width: "2px"
    height: "14px"
    gap: "2px"
    count: 5
  voice-caption:
    textColor: "{colors.eye-white}"
    typography: "{typography.voice-caption}"
    padding: "0 20px"
  shortcut-keycap:
    textColor: "{colors.muted-ink}"
    typography: "{typography.label}"
    rounded: "{rounded.keycap}"
    padding: "0 5px"
    height: "18px"
  task-input:
    backgroundColor: "{colors.raised-black}"
    textColor: "{colors.eye-white}"
    typography: "{typography.body}"
    rounded: "{rounded.field}"
    padding: "0 92px 0 12px"
    height: "30px"
  hint:
    textColor: "{colors.muted-ink}"
    typography: "{typography.caption}"
  hint-reply:
    textColor: "{colors.eye-white}"
    typography: "{typography.caption}"
  hint-action:
    textColor: "{colors.eye-white}"
    typography: "{typography.label}"
---

# Design System: Playful AI

## Overview

**Creative North Star: "The notch, alive"**

The agent is a quiet presence that lives in the MacBook notch, not a window. Closed, the whole interface is one black island: the notch's own outline, widened just enough to give it two ears. The left ear holds a pair of eyes; the right ear is empty at rest. macOS already draws its own green or orange privacy dot by the notch while the microphone is on, so the pill never adds a second dot: a healthy link shows nothing, and only a broken one leaves a small hollow ring. The resting pill carries no visible text and no chrome. A glance at the top of the screen should tell a power user mid-task that the agent is there, and nothing more.

Open, the same outline grows down just far enough for one thing: a bare task box (340 by 84), "Ask Reze anything…", with the voice shortcut as a keycap at its end. The eyes (and the waveform, while voice is busy) stay exactly where they were in their ears. A line appears under the box only when it has something to say (a voice result, a typed task's answer, an error, or a key or voice setup offer), and the outline grows a little further for it (340 by 106); with a key set and nothing to say there is no line. What is sent to Groq is the box's tooltip. It opens when the pointer rests on the pill or from the Dock, and closes when the pointer leaves or on Escape. Option+Space from any app never opens it or takes focus: it goes straight to voice. Hold it and talk (or, on a Mac without Accessibility permission, press once to start and again to stop). While voice is busy a lavender waveform fades into the right ear: five bars that sit flat until the microphone opens, then follow it, then ripple slowly while the speech is worked out and the answer is thought up, and quicker while the answer streams and is spoken; it fades away when voice is done. What was heard shows as a caption: the outline grows down a little (340 by 84) and the words sit centred under the notch; the answer then takes their place and grows sentence by sentence, each sentence spoken as soon as it is ready. While voice is busy, Escape from any app stops it. Listening, speech to text and speech run locally; answers come from Groq, and only the text of what was said or typed leaves the machine. A soft two-note chime marks the microphone opening and closing, and one low note a failure; Reze speaks nothing but its answer, never a filler while it thinks. The agent answers but cannot act on the computer yet, and says so when asked to. The paused-task card below is built for when it can (Cooperative Control, P4); until real runs are connected (R4/R5) only the test build's fake task reaches it.

The island is drawn in hardware black so it reads as continuous with the notch itself, on any wallpaper and in light or dark system appearance alike. Everything is black and white: warm white for the eyes and words, dimmed whites for secondary words and marks, and one raised black under the task box. The single hue is Voice Lavender, and it belongs to the voice waveform alone, so colour in the notch always means "Reze is listening or talking". Motion is calm and rare: the pill grows out of the notch once at launch, the outline morphs open and shut on request, the eyes blink and glance now and then, and the waveform moves only while voice is busy. Nothing animates on its own without end: no pulsing, spinning or shimmering.

The same look ships on macOS and Windows, works fully offline (system fonts only, no remote assets), and hides itself over full-screen apps.

**Key Characteristics:**
- One surface: a 260-wide, menu-bar-tall black island centred on the notch, which morphs into a 340 by 84 caption or a 340 by 84 panel (106 with its line). The window is always 340 wide; only its height changes, and it lets clicks through to the menu bar unless the panel is open.
- The notch's own geometry: flat top, concave flares, straight sides, rounded bottom, closed and open.
- Two eyes left; the right ear empty at rest, holding the voice waveform while voice is busy (or a hollow ring when the link is broken); both fixed in their ears in every size; no visible text on the resting pill. Captioned: one centred line or two of what was heard, then of the answer. Open: one task box with a keycap at its end, and one line (with at most one text button) only when there is something to say.
- Black and white, with one hue, Voice Lavender, for the voice waveform only.
- Calm motion: one-shot arrivals, a single path morph, occasional idle life, a waveform that moves only while voice is busy; under reduced motion the panel, caption and waveform only appear and fade, and nothing travels.

## Colors

A hardware-black island with warm-white marks, one raised black for touchable surfaces, and exactly one hue, for voice.

### Accent
- **Voice Lavender** (`voice-lavender`, #bfb3f3, `oklch(0.80 0.09 293)`): the voice waveform, and nothing else. A light, low-chroma lavender: 11:1 on Hardware Black, so it reads instantly on the notch, yet clearly dimmer than Eye White (19:1), so the eyes stay the brightest mark and the wave reads as a soft light rather than a neon sign. Chroma is held under Tailwind's violet-300 (#c4b5fd) on purpose: calmer, less "default purple".

### Neutral
- **Hardware Black** (`hardware-black`): the island fill, closed and open. Pure black so the pill is indistinguishable from the notch hardware it extends.
- **Raised Black** (`raised-black`): one step up from the island. Used only as the fill of the task box (and the key field in its place) and, on the paused card that takes its place, of Continue and the two answers, so it reads as set into the black without a border or shadow.
- **Eye White** (`eye-white`): the eyes, the voice caption, typed text, the reply line, the voice result in the panel, the text buttons and the focus outlines. A slightly warm white, never pure #fff.
- **Muted Ink** (`muted-ink`): Eye White at 60% opacity. Small secondary text and marks: the hint line, the task box placeholder, the keycap's label, and the fault ring. 6.8:1 on Hardware Black, 6.4:1 on Raised Black.
- **Dim Ink** (`dim-ink`): Eye White at 42% opacity. Non-text marks only: the keycap's mic icon (3.8:1 on Raised Black, above the 3:1 icons need), the task box's Return glyph, and the underline of the text buttons at rest.

### Named Rules
**The One Hue Rule.** Black and white, plus Voice Lavender for the voice waveform only. Nothing else in the notch is coloured: no status green (macOS draws its own microphone dot), no error red (a fault is carried by shape and words), no lavender on text, buttons or focus. A new state is drawn in Eye White, Muted Ink or Dim Ink.

**The Hardware Black Rule.** The island is always #000000, in light and dark system appearance alike. It does not switch themes, tint, or go translucent.

**The One Step Up Rule.** Raised Black is the only surface above the island, and only the panel's one focal control gets it: the task box, or on the paused card (which replaces it) Continue or the two answers. Nothing stacks a third level: the keycap inside the box is an outline, never a fill.

## Typography

**Body Font:** the system stack (-apple-system / SF Pro Text on macOS, Segoe UI Variable on Windows, then system-ui)

**Character:** Plain and native. Words appear only in the open panel and the voice caption, set in the OS's own face so the panel reads as part of the machine; the stack keeps the app offline with no font downloads.

### Hierarchy
- **Body** (400, 13px): text typed in the task box and its placeholder ("Ask Reze anything…"); the key field's masked text and its placeholder ("gsk_…").
- **Label** (500, 12px): the text buttons in the line under the task box; at 10.5px, +0.02em, in Muted Ink, the keycap ("⌥ Space" on a Mac, "Alt + Space" elsewhere, as the OS writes it).
- **Caption** (400, 12px, 18px line, one line, ellipsis when too long): the one line under the task box, shown only when it has something to say. A hint in Muted Ink (including "Thinking…" while a typed task waits); a voice result, a typed task's answer or the key field's error, in Eye White. An answer longer than the line can be read in full on hover.
- **Voice Caption** (400, 13px, 18px line, centred, two lines at most): the caption under the notch, in Eye White. What was heard, in curly quotes, until the answer starts; then the answer as it grows, without quotes; "I didn’t catch that."; or why voice can’t run: "Voice models aren’t installed. Run bun run voice:models.", "I can’t hear you. Allow the microphone for Playful AI in your system settings.", "I lost the microphone. Check it’s connected, then try again.", "Voice hit a snag. Try again."; or why there is no answer, in Groq's plain words: "Groq took too long to answer. Try again.", "I can’t reach Groq. Check your internet connection.", "The connection to Groq dropped. Try again.", "Groq didn’t accept the key. Check it in the panel.", "Groq’s limit is reached. Try again in N seconds." ("Try again in a moment." when Groq gives no wait), "Groq had a problem answering. Try again.", "Groq sent an empty answer.", "Groq sent an answer I couldn’t read.", and "Answers hit a snag. Try again." when there is no detail (the same sentences name GLM when the backup brain was the one that failed).

### Named Rules
**The Silent Island Rule.** The resting pill shows no visible words. Voice is shown by the waveform, a broken link by the fault ring, and both are announced through a screen-reader-only `role="status"` line: "Reze: Opening the microphone" / "Listening" / "Working out what you said" / "Thinking" / "Replying" while voice is busy; "Reze: " and the whole answer once spoken, or the voice caption, when there is one; otherwise "Playful AI: " and the link status ("Connected" / "Checking" / "Desktop app only" / "Not connected"). Words live only in the open panel and the voice caption.

**The Honest Line Rule.** The agent never claims a feature that is not built. It listens, writes down what it heard, answers through Groq and speaks the answer; it cannot act on the computer yet. When a request asks for an action and the model gives no words of its own, Reze answers "I can’t <action> yet, but controlling your Mac is coming soon." (several actions joined by " and "; each written as what to do, with the named app in place of "the app" or added as " in <app>"). Nothing is ever executed. While the answer is on its way Reze says nothing: no spoken filler ("Hmm." and "One sec." were removed as grating); the waveform's thinking ripple is the only sign. With nothing to say it answers "Sorry, I don’t have an answer for that." Without a Groq key both a spoken request and a typed task get "I need a Groq key to answer. Add one in the panel." (spoken only for the spoken one); "I can’t do tasks yet. My hands arrive in a later build." remains only outside the desktop app, where there is no brain. The line under the task box shows, in order: the voice result while there is one (the same words as the voice caption); "That doesn’t look like a Groq key." in Eye White after the key field refuses what was entered; "Only the text you say or type goes to Groq." while the key field shows; "Thinking…" in Muted Ink while a typed task waits, then its answer in Eye White (or why there is none, in Groq's plain words), shown, never spoken; "I can’t hear you." with the text button "Open microphone settings" once the microphone was refused, until it works again; on a Mac in toggle mode with voice ready, "Press ⌥ Space to talk, again to stop." with the text button "Enable hold-to-talk"; nothing when no key is set; "Only the text you say or type goes to Groq." with the text button "Remove key" when a Groq key was saved in the panel; "Voice needs its models: run bun run voice:models." when the models are missing; "⌥ Space is taken by another app, so voice can’t use it yet." when another app owns the shortcut; and otherwise nothing: no line. A development key from `GROQ_API_KEY` leaves nothing to say. "Only the text you say or type goes to Groq." is the task box's tooltip (and so its accessible description) once a key is set, and while the key field shows. How to talk ("Hold ⌥ Space and talk, or type a task." in hold mode; "Press ⌥ Space to talk and again to stop, or type a task." in toggle mode; "Type a task and press Return." before voice status is known) is the keycap's tooltip, not a line.

## Layout

The window has one width and four heights, set by the main process (`electron/notch-layout.ts`). It is always 340px wide (`OPEN_SIZE.width`) at the same x, centred at the top of the primary display and re-placed when displays change; only its height changes with the mode. Changing x and width together made macOS show one stale frame on close and the eyes jump 40pt, so the width never changes. Closed, it is as tall as the menu bar on a notched Mac (the display's work-area offset), or 32px where there is no notch, including Windows, and the 260px pill (`PILL_WIDTH`) is drawn in its middle. Closed and captioned, the window ignores the mouse with forwarding on (`setIgnoreMouseEvents(true, { forward: true })` in `electron/window.ts`): clicks fall through to the menu bar under its transparent sides (and under the pill and caption themselves), while mouse moves still reach the page, so hovering the pill still opens the panel. Only the open window (and the paused card) takes clicks. Paused (`PAUSED_SIZE`, 340 by 196) is granted by the main process only while a task is really paused; asked for at any other time, the page gets the open panel's size.

The notch hardware is 179pt wide and 32pt tall (measured with AppKit on a MacBook Air, Mac14,2), leaving an ear of about 40pt on each side. Both ears share one anchor, the ear centre (22px from the outer edge):

- **Left ear:** the pair of eyes, centred vertically and on the ear centre, 4px apart.
- **Right ear:** empty at rest. The voice waveform, centred vertically and on the ear centre, while voice is busy; the fault ring in the same spot while the link is broken.

Captioned, the window is 340 by 84 (`CAPTION_SIZE`); open, 340 by 106 (`OPEN_SIZE`), of which the outline fills 84 (the bare box) or all 106 (the box and its line). The line's growth is a path morph inside the one window size, never a second native resize. In the page the transparent strip under a bare box takes no pointer (only the drawn outline and the panel's controls do), so resting there does not hold the panel open; at the OS level, though, the open window takes every click in its rectangle, so that 22px strip blocks clicks to whatever lies beneath it until the panel closes. Both stay centred and flush with the top, and the open panel wins over the caption: the voice result moves into the panel's one line. The window is always centred on the notch, so its centre line is the notch's at every height, and everything that must hold still is placed from that line in CSS, never from a measured window size. React learns of a native resize a frame or more late; anything placed from that stale size jumps while the panel opens or closes. So:

- **The outline** is drawn in one fixed 340 by 106 box centred on the window (`left: calc(50% - var(--box-width) / 2)`); the closed pill is the middle 260px of that box (drawn 40px in), and the window clips what lies below it. Only the open/caption state and whether the open panel's line has something to say change the path (CSS picks one of three shapes, `--d-closed`, `--d-short`, `--d-tall`, the tall one via `.open:has(.said)`), never the window size.
- **The ears** hang off the centre line: eyes at `50% − 130px + 22px`, the right-ear marks at `50% + 130px − 22px`, both at half the closed pill's height (the menu bar's, remembered while the window is taller). No position transition.

The panel's content sits on a 14px inset from each side of the window, 8px inside the outline's straight sides (which stand 6px in, at the flares). Words share two left edges: the 14px inset (the box) and the box's 12px text inset at 26px (typed text, the line under it).

- **Task box:** top 40 (clear of the camera band and the ears), full width between the 14px insets, 30px tall; 8px from the outline's straight sides and 14px from its bottom when bare.
- **Keycap:** inside the box at its right end, 6px in and centred; the box's text stops 92px from its right edge while the keycap shows, 30px once the Return glyph takes its place.
- **Hint line:** top 76, 6px under the box, from the 26px text inset to the right 14px inset, one line, 12px above the outline's bottom; a text button follows the words 8px after them and never shrinks, and the words end in an ellipsis instead.

The voice caption sits at top 40, between 20px insets, centred: below the 32px camera band, two 18px lines at most, 8px above the outline's bottom.

Nothing is placed in the middle 179pt over the camera housing: closed, the middle of the pill is empty; captioned and open, nothing sits in the top 32px of that band.

## Elevation & Depth

Flat. The window is frameless and transparent with no shadow (`hasShadow: false`), and the island has no shadow, border, blur or gradient. Depth comes only from the island being the same black as the hardware: it reads as part of the machine, not as a layer above it. Inside the open panel, the one step of depth is tonal: Raised Black under the task box. The only lines drawn are the keycap's outline (1px inset of Eye White at 16%, so it reads as a key, not a surface) and focus and link marks: the task box's focus ring, a 1px inset of Eye White at 24% (`box-shadow: inset 0 0 0 1px rgb(245 245 243 / 0.24)`); the global keyboard focus outline on the text buttons, 2px Eye White, 3px out; and the text buttons' underline.

### Named Rules
**The Part Of The Machine Rule.** No shadow, border, blur or glow on the island. If it looks like it floats, it is wrong.

## Shapes

The outline is the MacBook notch's own, measured from a photo of the real notch and drawn as one SVG path (`lib/notch-path.ts`) at all three sizes:

- **Flat top** flush with the screen edge.
- **Concave top flares** (6px): a quadratic curve on each side where the screen's rounded corner meets the notch, about 16% of the height.
- **Straight sides.**
- **Rounded bottom corners** (9px): cubic Béziers using the 0.5523 quarter-circle constant, about 24% of the height. On a short pill the radius is capped so it never curves past the flare.

Closed, captioned and open share the same commands in the same order, so the browser can interpolate one into the other with CSS `d`.

Marks inside are soft pills and circles: the eyes are 6 by 10 capsules (3px radius), the waveform's bars 2 by 14 (1px radius), the fault ring a 7px hollow circle, the keycap a small key (5px radius on 18px), the task box gently rounded (10px radius on 30px).

## Components

### Island
The black notch-shaped fill that is the whole window. Hardware Black, no border, no shadow. At launch it grows sideways out of the notch: a clip-path opens from the notch's width (184px centred) to the full width over 560ms on the expo ease, after a 120ms delay.
- **Growing** (to the caption or the panel): the window grows taller first, then the path morphs to the larger shape (420ms, ease-expo).
- **Shrinking:** the path morphs to the smaller shape first (300ms, ease-out), then the window shrinks back to the menu bar's height (after 320ms, `CLOSE_MOTION_MS`); it lets clicks through again from that moment.
- **Triggers:** hover opens after the pointer rests 200ms and closes 450ms after it leaves; clicking the Dock icon opens it pinned with the task box focused; Option+Space never opens it or takes focus (see Voice Waveform and Voice Caption); focusing the task box (or the key field) pins it open while typing; Escape closes it and blocks hover until the pointer leaves, except while voice is busy, when Escape interrupts voice instead (see Voice Caption), and while a task is paused, when Escape does nothing (see Paused Card). A confirmation (see Confirm Card) opens it pinned, whatever it was doing; while one waits, leaving, Escape and the close control cannot close it, and Escape answers the card instead.

### Eyes (signature)
Two Eye White capsules, 6 by 10 (3px radius), 4px apart, in the left ear. The companion's face.
- **Arrival:** fade in over 260ms, 420ms after launch.
- **Fixed:** they stay in the left ear at 6 by 10, closed and open. No travel, no scaling, no position transition.
- **Blink:** the lids shut fast (70ms to a 0.1 vertical scale) and open softly (160ms, ease-out). One blink every 4 to 7 seconds, the first after 1.5 to 3 seconds. One extra blink acknowledges a submitted task.
- **Glance:** both eyes slide 2px left or right (340ms, ease-in-out) and hold for 0.9 to 1.4 seconds. One glance every 8 to 14 seconds, the first after 3 to 5 seconds. While voice is listening, working out what was said, thinking or replying, they glance right, toward the waveform, and hold.
- **Idle life pauses** while the window is hidden and is off entirely under reduced motion.

### Fault Mark
The right ear is empty at rest: no status dot. macOS draws its own green or orange privacy dot by the notch while the microphone is on, so a dot of ours read as a duplicate, and "connected" is the normal state that needs no mark. Only a broken link to the main process ("Not connected") draws anything: a 7px hollow ring, 1.5px of Muted Ink.
- **Why a ring, not a colour:** shape carries the fault, so it survives the One Hue Rule and colour blindness alike; hollow reads as "missing", and it is quiet enough not to shout from the top of the screen. The words ("Playful AI: Not connected") reach screen readers through the status line.
- **Arrival:** a 420ms fade after 480ms; no ring, no scale, no loop.
- **Voice:** the waveform takes the ear while voice is busy; the ring returns after.
- **Checking, outside the desktop app:** nothing.

### Voice Waveform
Five Voice Lavender bars, 2 by 14 (1px radius), 2px apart (18px wide, well inside the ~40pt ear), in the right ear while voice is starting, listening, working out what was said, thinking or replying. Each bar's height is `0.15 + amp × e × w × 0.85` of 14px: `e` shapes the wave (0.45, 0.75, 1, 0.75, 0.45, tallest in the middle), `amp` is how loud it is, `w` is a ripple that travels left to right across the bars. `amp` and `w` are registered custom properties (`@property`), so a change of phase eases (160ms, ease-out) instead of jumping.
- **Presence:** fades in over 180ms when voice starts and out over 320ms when it ends, settling flat as it goes. Absent the rest of the time: the ear is empty.
- **Starting:** from the press until the microphone delivers its first frame, `amp` is 0: five flat lavender dots. They show the key was heard without claiming the microphone is open.
- **Listening:** `amp` is the live microphone level (`--level`, 0 to 1, about 30 updates a second, eased over 70ms), with a gentle 700ms ripple, so silence is flat and speech rises. After the key is released, recording runs on for 250ms (`TAIL_MS`) so the last word is not cut off.
- **Transcribing and thinking:** a calm idle wave, `amp` 0.4, a 1100ms ripple (ease-in-out, alternating), each bar 180ms behind the one before.
- **Speaking:** while the answer streams and is spoken, full height, `amp` 1, a quicker 460ms ripple, each bar 110ms behind: the one lively moment in the notch.
- **Life:** the ripple runs only while a voice phase lasts, so the wave never outlives a request.
- **Reduced motion:** no ripple and no easing between heights: the waveform fades in and out, holds a still shape per phase (flat while starting, low while transcribing and thinking, full while speaking), and while listening still follows the level, since that is information, not decoration.

### Voice Caption
One or two centred lines of Voice Caption type in Eye White under the notch (top 40, 20px insets, clamped to two lines). The window grows to 340 by 84 and the outline grows down with the same morph as opening; the words fade in once the outline has started to grow (220ms after a 120ms delay) and fade out first (120ms).
- **Heard and thinking:** what was heard, in curly quotes, from the moment it is written down until the first sentence of the answer arrives.
- **Answering:** the answer replaces it and grows one sentence at a time, clamped to two lines. Each sentence is spoken as soon as it is ready, and the sentences play back to back with no gap. The answer stays until 4 seconds after the last sentence finishes playing (`CAPTION_MS`). Talking again stops the reply.
- **Nothing heard:** "I didn’t catch that." for 1.5 seconds (`NOTHING_HEARD_MS`).
- **Unavailable:** the reason voice can’t run (models missing, microphone denied, microphone lost, engine error) or, when there is no answer, Groq's plain-English reason, for 4 seconds.
- **Interrupted:** while voice is busy (recording, thinking or speaking) the main process claims Escape as a global shortcut, so it works from any app. Escape stops the recording without sending it, stops the answer, drops any speech still queued and clears the caption at once. Escape is given back as soon as voice is idle (about 300ms after the reply should have finished playing), so it keeps working in other apps the rest of the time.
- **Panel wins:** when the panel opens, it takes the window; the caption's words move into the panel's one line, in Eye White. The microphone refusal is the exception: the panel shows "I can’t hear you." and its text button instead of the long sentence.
- **Reduced motion:** the words appear and leave with no fade, and the outline does not morph.

### Pause Mark
A task is paused, waiting for the person (Cooperative Control). Two still bars, 2 by 8px, 3px apart, 1px radius, in Muted Ink, centred on the right ear's anchor. It fades in (220ms, ease-out) once the pause caption has gone and stays until the task continues, stops or expires. No pulse, no loop: it says "waiting for you" by being there. Right-ear priority: the voice waveform, then the pause mark, then the fault ring; only one ever shows. Screen readers get the pause from the status line, not the mark.

### Paused Card
What takes the task box's place while a task is paused: why it paused, what is done and what is left, a question about an uncertain step, and the person's explicit choices. 340 by 196 (the outline morphs to it like the panel).
- **The pause moment:** the eyes blink once, the outline grows into the caption shape for 4s with "Paused. You clicked." (the activity's kind only, never what or where), then shrinks back and the pause mark fades in. No sound. The panel never opens by itself: it opens on hover or from the Dock, as always.
- **Reason line** (top 40, 26px text inset): Body type in Eye White, "You clicked, so I paused.", one line with an ellipsis. At its right, "until 14:32" in Muted Ink Caption type with tabular figures: the fixed time the task is kept until (10 minutes), never a countdown. Then the close control.
- **Close control:** a 20px icon button, a stroked × in Dim Ink (Eye White on hover), accessible name "Close panel". It only hides the panel; the task stays paused and the mark stays.
- **Step rows** (from top 64, 18px each, Caption type): the 2 most recent done steps (a stroked check in Dim Ink, words in Muted Ink), then the next 2 (a stroked arrow in Muted Ink, words in Eye White); "+N earlier" / "+N more" in Muted Ink at the row's end. Each row one line with an ellipsis and the whole step on hover; screen readers get the whole lists.
- **Question** (an uncertain step only): Body type in Eye White, at most two lines, at top 106; the rows shrink to the last done step and the next one to make room.
- **Controls** (top 152, 14px inset): Continue is the card's one solid thing, the task box's own material (Raised Black, 30px tall, 10px radius, no border, 13px Eye White, weight 500); hover adds the task box's faint focus ring, press scales to 0.97. With a question, two equal buttons take its place: "Yes, skip it" and "No, do it again"; neither is the default. Stop is the Text Button, right-aligned. After a click every control is disabled (45%) until the main process answers.
- **Keyboard:** no control has focus when the card opens; Tab reaches the answers or Continue, then Stop, then Close. Return presses nothing on the card (Return confirms sensitive actions elsewhere). Escape does nothing while a task is paused; the close control hides the card.
- **After:** Continue: the task box comes back and the line reads "Carrying on. Esc stops." while the eyes glance once to the right ear (Escape from any app stops the run). Stopped, expired or finished: the line says the main process's last words once ("Okay, I stopped that task."). A refused choice: "That task can’t continue anymore."
- **Reduced motion:** no morph and no mark fade; the card and the caption only fade.

### Confirm Card
A sensitive step of a run waits for the person (R5): main sends what will happen, built from the resolved target ("Click “Delete” in Mail"), and the page holds only that text and its id. The card takes the task box's place at the open size (340 by 106, the tall outline); in the open panel it comes first, then the paused card, then the task box.
- **Arrival:** the panel opens by itself and is pinned until main says the confirmation is over (main brings the window forward); hover, leaving, Escape and the close control cannot close it meanwhile. It fades in like the Task Panel (260ms after 140ms); no sound, no blink, no pulse.
- **What will happen** (top 40, 26px text inset to the 14px inset): Body type in Eye White, at most two lines, the whole text on hover and to screen readers.
- **How to answer** (top 80, 8px above the outline's bottom): "Click here, then", the Keycap's key ("Return" on macOS, "Enter" elsewhere), "to go ahead", in Muted Ink Caption type; Cancel at the right on the 14px inset, the Text Button (12px, like Stop), tooltip "Cancel (Esc)".
- **Focus:** the card never takes keyboard focus when it appears: a Return typed for another app would land on it and approve something unread (found in the final checks). The person clicks the card (the panel takes focus without activating Playful AI), then presses Return.
- **Yes:** only a fresh, plain Return (no modifier, not held, not mid-composition, not on a focused control) while the card is shown in the open panel, counted from 400ms after the window reaches the open size (once the card has faded in), so a keypress meant for the task box never lands on it. There is no yes button, no voice yes, no initial focus and no timer in the page (main times it out).
- **No:** Cancel, or Escape in the page. Tab reaches Cancel; Return on a focused Cancel cancels.
- **After answering:** the row dims to 45% and nothing answers again until main closes the confirmation (or refuses the answer); then the card goes, the task box comes back and the panel is unpinned, so leaving closes it as usual.
- **Screen readers:** a status line, "Reze wants to: Click “Delete” in Mail. Click this card, then press Return to go ahead, or Escape to cancel."
- **Reduced motion:** no morph; the card only fades.

### Earcons
Three short sounds synthesised with Web Audio (`lib/earcons.ts`, no files), quiet (peak gain 0.08 to 0.1) with a soft 8ms attack so nothing clicks:
- **Listen start:** E5 up to A5, two 60ms sine notes, when the microphone opens.
- **Listen stop:** A5 down to E5, two 50ms sine notes, when the key is released and recording ends.
- **Error:** one low 150ms A3 triangle note when voice can't run or no answer comes.
They are decoration: with no audio device they stay silent and voice works the same. Nothing else makes a sound except Reze's spoken answer.

### Task Panel
The open panel's content: one task box (or the key field in its place) with the keycap at its end, and the hint line when it has something to say. Nothing else: no greeting, no title.
- **Arrival:** fades in over 260ms after a 140ms delay, so the outline has started to grow first; leaves first on close (120ms fade). Hidden from assistive tech and inert while closed.
- **The one line:** Caption type, one line, an ellipsis when it runs long; its words are a `role="status"` region, always mounted so it is in place before it has words. What it says, and when it says nothing, is set by the Honest Line Rule.
- **Line in:** the outline grows from 84 to 106 (420ms, ease-expo) and the line fades in after it starts (220ms after 160ms). **Line out:** the words go at once and the outline shrinks back over the same morph.

### Text Button
At most one, after the words in the line under the task box: "Enable hold-to-talk" (asks for Accessibility so the shortcut can be held), "Open microphone settings" (opens the system's microphone privacy page) or "Remove key" (forgets the key saved in the panel). A real `type="button"`, Label type in Eye White, no fill, no border, underlined 2px below the text.
- **Rest:** underline in Dim Ink.
- **Hover:** underline in Eye White.
- **Focus:** the global keyboard focus outline (2px Eye White, 3px offset, 3px radius).

### Keycap
The voice shortcut, inside the task box at its right end: an 11px stroked mic icon in Dim Ink, 6px gap, then the shortcut as a key: 18px tall, 5px side padding, 5px radius, a 1px inset outline of Eye White at 16%, no fill, Muted Ink Label type at 10.5px (+0.02em). It shows how to talk where the eye already is; its tooltip says how ("Hold ⌥ Space and talk, or type a task."). Informational, not a button. Absent until the main process reports the shortcut, and on the key field.
- **Typing:** fades out (160ms) as the Return glyph takes its place; back when the box is empty again.

### Task Box
The panel's one focal element. A Raised Black field (30px tall, 10px radius, 12px left padding; 92px right while the keycap shows, 30px while typing), no border, Body type in Eye White with a Muted Ink placeholder ("Ask Reze anything…"); its screen-reader name stays "Ask for a task". Once a key is set its tooltip and accessible description are "Only the text you say or type goes to Groq."
- **Focus:** a faint 1px inset ring of Eye White at 24%; no outline, no glow.
- **Ready:** once the box holds something to send, a 12px stroked Return glyph in Dim Ink slides in at its right end in the keycap's place (160ms, ease-out, 3px): Return is how a task is sent, and there is no send button. Decorative (`aria-hidden`); gone again when the box is empty, and not shown on the key field.
- **Submit:** Return clears the box and the eyes blink once. With a key, the line reads "Thinking…" in Muted Ink, then the answer in Eye White: text only, never spoken, one line with the whole answer on hover. A newer task replaces an older answer still on its way. Without a key the line gives the honest reply (see the Honest Line Rule).

### Key Field
Takes the task box's place (nothing opens it yet: "Add backup key" went with the GLM backup on 2026-12-06, and a new entry point for a Groq key is still to be chosen): the same position, Raised Black field and focus ring, no keycap, a password field so the key is masked, placeholder "gsk_…", screen-reader name "API key"; it takes a Groq key; tooltip "Only the text you say or type goes to Groq.". Focus moves into it, so the panel stays open.
- **Return:** sends the key straight to the main process and clears the field; the key is never kept in the page. Once it is accepted the task box comes back, focused.
- **Refused:** the field stays, is marked invalid, and the line reads "That doesn’t look like a Groq key." (or "This computer can’t store the key safely." when there is no OS encryption).
- **Escape:** back to the task box; the panel stays open.

### Motion tokens
Three easings carry every movement: ease-out `cubic-bezier(0.22, 1, 0.36, 1)` for settling and closing, ease-expo `cubic-bezier(0.16, 1, 0.3, 1)` for arrivals and opening, ease-in-out `cubic-bezier(0.76, 0, 0.24, 1)` for moving between two places. All keyframe animation runs only under `prefers-reduced-motion: no-preference`; under `reduce` there is no morph, no glance or blink transition, no idle loop, no waveform ripple or height easing, no Return-glyph slide or keycap fade, and no caption fade; the panel and the waveform only fade.

## Do's and Don'ts

### Do:
- **Do** keep the two eyes in the left ear and the voice waveform (or the fault ring) in the right ear, both on the 22px ear centre, at every size: they never travel, grow or hide when the window changes size.
- **Do** place the ears and the outline from the window's centre line in CSS, never from a measured window width, so nothing jumps while the window resizes.
- **Do** keep the island Hardware Black (#000000) on every platform and system appearance.
- **Do** keep the notch's own outline (6px concave flares, 9px rounded bottom) when the pill changes size, and open by morphing that same path.
- **Do** keep the open panel to one focal element: the task box with its keycap, 340 by 84; grow to 106 only for a line that has something to say, with at most one text button.
- **Do** keep small text at 4.5:1 or above: Muted Ink is the dimmest a word may be, and Dim Ink is for non-text marks only.
- **Do** keep words in the open panel and the voice caption only, in the system face.
- **Do** keep Raised Black for the panel's focal control only: the task box, or the paused card's Continue and answers.
- **Do** keep motion calm and one-shot: emerge once at launch, morph once per open or close, blink and glance occasionally, and move the waveform only while voice is busy.
- **Do** keep the panel black and white; lavender is for the waveform alone.
- **Do** open the panel only on hover or from the Dock, or by itself, pinned, for a confirmation (R5).
- **Do** turn the morph, idle life, the waveform's ripple and the caption's fade off under reduced motion, leaving only the panel's and the waveform's fades, and pause idle life while the window is hidden.
- **Do** ship the same look on macOS and Windows, with system fonts and no remote fonts or assets.
- **Do** hide the pill over full-screen apps and keep the Dock icon.
- **Do** let clicks through to the menu bar whenever the panel is not open; only the open panel takes the pointer.

### Don't:
- **Don't** put visible text on the resting pill; words under the notch belong to the voice caption only.
- **Don't** add pulsing or looping animation that runs on its own; the waveform's ripple is the only repeat, and only while voice is listening, working out what was said, thinking or replying.
- **Don't** put a status dot in the right ear: macOS draws its own microphone dot, and "connected" needs no mark.
- **Don't** let the voice shortcut open the panel or take focus.
- **Don't** let the caption push the panel aside: the open panel always wins, and the voice result moves into its one line.
- **Don't** show a line just to fill space: no greeting, no standing hint, no privacy line when a key is set (that is the box's tooltip).
- **Don't** let the line under the task box wrap: it is one line, and long words end in an ellipsis so the text button stays in view.
- **Don't** move the waveform before the microphone delivers sound: while starting it sits flat.
- **Don't** introduce a hue beyond Voice Lavender, or use lavender for anything but the waveform.
- **Don't** add a shadow, border, blur or glow to the island.
- **Don't** place anything in the middle 179pt over the camera housing (the closed pill's middle, the top 32px of the caption and the open panel).
- **Don't** present planned agent features (acting on the computer) as working: the agent answers, and says plainly that it can’t act yet.
- **Don't** fill a short wait with speech: no "Hmm." or "One sec."; the waveform shows it is thinking. Only a slow step earns words (the user asked for this on 2026-12-06): "Opening WhatsApp!" when a step is still running after 0.7 s (typing is just "Typing!", never the text). Never "Thinking.": it fired on a plain "Hi" and Kokoro read it flat and sad. Progress words end in "!" so Kokoro reads them bright. The model's own sentence beside a plan is never spoken: only the verified result, once.
- **Don't** hold Escape when voice is idle: it is claimed globally only while voice is recording, thinking or speaking, or while a continued task runs.
- **Don't** let Escape stop, continue or hide a paused task: it does nothing while paused; Stop ends the task, and the close control hides the card.
- **Don't** open the paused card by itself, give any of its controls initial focus, or let Return press one: every choice about a paused task is a deliberate click.
- **Don't** let anything but a fresh Return in the open panel say yes to a confirmation: no yes button, no voice yes, no default focus, no timer.
