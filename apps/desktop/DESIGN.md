---
name: Playful AI
description: A quiet agent that lives in the MacBook notch, not a window.
colors:
  hardware-black: "#000000"
  raised-black: "#1c1c1e"
  eye-white: "#f5f5f3"
  muted-ink: "rgb(245 245 243 / 0.6)"
  dim-ink: "rgb(245 245 243 / 0.42)"
  live-green: "#32d74b"
  fault-coral: "#ff6b5e"
typography:
  title:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"SF Pro Text\", \"Segoe UI Variable Text\", \"Segoe UI\", system-ui, sans-serif"
    fontSize: "17px"
    fontWeight: 600
    lineHeight: "24px"
    letterSpacing: "-0.01em"
  body:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"SF Pro Text\", \"Segoe UI Variable Text\", \"Segoe UI\", system-ui, sans-serif"
    fontSize: "14px"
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
  chip: "12px"
  bar: "1px"
  dot: "50%"
spacing:
  eye-gap: "4px"
  ear-centre: "22px"
  panel-inset: "20px"
components:
  island:
    backgroundColor: "{colors.hardware-black}"
    rounded: "{rounded.notch-bottom}"
    width: "260px"
    height: "32px"
  island-caption:
    backgroundColor: "{colors.hardware-black}"
    rounded: "{rounded.notch-bottom}"
    width: "400px"
    height: "92px"
  island-open:
    backgroundColor: "{colors.hardware-black}"
    rounded: "{rounded.notch-bottom}"
    width: "400px"
    height: "156px"
  eye:
    backgroundColor: "{colors.eye-white}"
    rounded: "{rounded.eye}"
    width: "6px"
    height: "10px"
  status-dot-live:
    backgroundColor: "{colors.live-green}"
    rounded: "{rounded.dot}"
    size: "7px"
  status-dot-idle:
    backgroundColor: "{colors.dim-ink}"
    rounded: "{rounded.dot}"
    size: "7px"
  status-dot-fault:
    backgroundColor: "{colors.fault-coral}"
    rounded: "{rounded.dot}"
    size: "7px"
  voice-bars:
    backgroundColor: "{colors.eye-white}"
    rounded: "{rounded.bar}"
    width: "2px"
    height: "14px"
    gap: "2px"
  voice-caption:
    textColor: "{colors.eye-white}"
    typography: "{typography.voice-caption}"
    padding: "0 24px"
  greeting:
    textColor: "{colors.eye-white}"
    typography: "{typography.title}"
  shortcut-chip:
    backgroundColor: "{colors.raised-black}"
    textColor: "{colors.eye-white}"
    typography: "{typography.label}"
    rounded: "{rounded.chip}"
    padding: "0 10px"
    height: "24px"
  task-input:
    backgroundColor: "{colors.raised-black}"
    textColor: "{colors.eye-white}"
    typography: "{typography.body}"
    rounded: "{rounded.field}"
    padding: "0 12px"
    height: "36px"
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

The agent is a quiet presence that lives in the MacBook notch, not a window. Closed, the whole interface is one black island: the notch's own outline, widened just enough to give it two ears. The left ear holds a pair of eyes; the right ear holds one status dot. The resting pill carries no visible text and no chrome. A glance at the top of the screen should tell a power user mid-task that the agent is there and whether it is connected, and nothing more.

Open, the same outline grows down into a short panel (400 by 156). The eyes and the status dot stay exactly where they were in their ears; the panel unfolds beneath them: a one-line greeting, a voice-shortcut chip, one task box and one line under it that says how to talk, or shows the last voice result. It opens when the pointer rests on the pill or from the Dock, and closes when the pointer leaves or on Escape. Option+Space from any app never opens it or takes focus: it goes straight to voice. Hold it and talk (or, on a Mac without Accessibility permission, press once to start and again to stop). While voice is busy the status dot becomes three bars that sit flat until the microphone opens, then follow it, then wave while the speech is worked out and while the reply plays. What was heard shows as a caption: the outline grows down a little (400 by 92) and the words sit centred under the notch. Voice runs locally and works; doing tasks is not built yet, so a spoken or typed request gets the same honest "not yet", spoken aloud for voice.

The island is drawn in hardware black so it reads as continuous with the notch itself, on any wallpaper and in light or dark system appearance alike. Colour appears only as signal: warm white for the eyes and words, one live hue for "connected", one fault hue for errors, a dimmed white for everything in between, and one raised black under the task box and the shortcut chip. Motion is calm and rare: the pill grows out of the notch once at launch, the outline morphs open and shut on request, the eyes blink and glance now and then, and the voice bars move only while voice is busy. Nothing animates on its own without end: no pulsing, spinning or shimmering.

The same look ships on macOS and Windows, works fully offline (system fonts only, no remote assets), and hides itself over full-screen apps.

**Key Characteristics:**
- One surface: a 260-wide, menu-bar-tall black island centred on the notch, which morphs into a 400 by 92 caption or a 400 by 156 panel.
- The notch's own geometry: flat top, concave flares, straight sides, rounded bottom, closed and open.
- Two eyes left, one status dot (or three voice bars) right, fixed in their ears in every size; no visible text on the resting pill. Captioned: one centred line or two of what was heard. Open: greeting, shortcut chip, task box, one line (with at most one text button) unfold below them.
- One live hue and one fault hue; everything else is black, raised black or warm white.
- Calm motion: one-shot arrivals, a single path morph, occasional idle life, voice bars that move only while voice is busy; under reduced motion the panel and caption only appear and fade, and the bars wave no more.

## Colors

A hardware-black island with warm-white marks, one raised black for touchable surfaces, and exactly two signal hues.

### Primary
- **Live Green** (`live-green`): the one live hue. Used only on the status dot when the link to the desktop app is connected.

### Secondary
- **Fault Coral** (`fault-coral`): the one fault hue. Used only on the status dot when the link is in error ("Not connected").

### Neutral
- **Hardware Black** (`hardware-black`): the island fill, closed and open. Pure black so the pill is indistinguishable from the notch hardware it extends.
- **Raised Black** (`raised-black`): one step up from the island. Used only as the fill of the task box and the shortcut chip, so they read as set into the black without a border or shadow.
- **Eye White** (`eye-white`): the eyes, the voice bars, the voice caption, the greeting, the chip label, typed text, the reply line, the voice result in the panel, the text buttons and the focus outlines. A slightly warm white, never pure #fff.
- **Muted Ink** (`muted-ink`): Eye White at 60% opacity. Small secondary text only: the hint line and the task box placeholder. 6.8:1 on Hardware Black, 6.4:1 on Raised Black.
- **Dim Ink** (`dim-ink`): Eye White at 42% opacity. Non-text marks only: the status dot while checking or outside the desktop app, the chip's mic icon (3.8:1 on Raised Black, above the 3:1 icons need), and the underline of the text buttons at rest.

### Named Rules
**The Two Signals Rule.** One live hue, one fault hue, nothing else. A new state reuses Live Green, Fault Coral or Dim Ink; it never introduces a third hue.

**The Hardware Black Rule.** The island is always #000000, in light and dark system appearance alike. It does not switch themes, tint, or go translucent.

**The One Step Up Rule.** Raised Black is the only surface above the island, and only the task box and the shortcut chip get it. Nothing stacks a third level.

## Typography

**Body Font:** the system stack (-apple-system / SF Pro Text on macOS, Segoe UI Variable on Windows, then system-ui)

**Character:** Plain and native. Words appear only in the open panel and the voice caption, set in the OS's own face so the panel reads as part of the machine; the stack keeps the app offline with no font downloads.

### Hierarchy
- **Title** (600, 17px, 24px line, -0.01em): the greeting "Hi, I’m Playful." Once per panel.
- **Body** (400, 14px): text typed in the task box and its placeholder ("Ask for a task…").
- **Label** (500, 12px): the shortcut chip ("⌥ Space" on a Mac, "Alt + Space" elsewhere, as the OS writes it), and the text buttons in the line under the task box.
- **Caption** (400, 12px, 18px line, one line, ellipsis when too long): the one line under the task box. A hint in Muted Ink; a voice result or the reply after a task is asked, in Eye White.
- **Voice Caption** (400, 13px, 18px line, centred, two lines at most): the caption under the notch, in Eye White. What was heard, in curly quotes; "I didn’t catch that."; or why voice can’t run: "Voice models aren’t installed. Run bun run voice:models.", "I can’t hear you. Allow the microphone for Playful AI in your system settings.", "I lost the microphone. Check it’s connected, then try again.", "Voice hit a snag. Try again."

### Named Rules
**The Silent Island Rule.** The resting pill shows no visible words. Status is carried by the dot (or the voice bars) and announced through a screen-reader-only `role="status"` line: "Playful AI: Opening the microphone" / "Listening" / "Working out what you said" / "Replying" while voice is busy, otherwise "Playful AI: " and the voice caption when there is one, otherwise the link status ("Connected" / "Checking" / "Desktop app only" / "Not connected"). Words live only in the open panel and the voice caption.

**The Honest Line Rule.** The panel never claims a feature that is not built. Voice works: it listens, writes down what it heard and speaks a reply. Acting on a task does not, so every request, typed or spoken, gets the same reply: "I can’t do tasks yet. My hands arrive in a later build." (shown under the task box, spoken aloud after a voice request). The line under the task box shows, in order: the voice result while there is one (the same words as the voice caption); the typed-task reply; "I can’t hear you." with the text button "Open microphone settings" once the microphone was refused, until it works again; on a Mac in toggle mode with voice ready, "Press ⌥ Space to talk, again to stop." with the text button "Enable hold-to-talk"; otherwise the hint: "Hold ⌥ Space and talk, or type a task." in hold mode; "Press ⌥ Space to talk and again to stop, or type a task." in toggle mode on Windows; "Voice needs its models: run bun run voice:models." when the models are missing; "⌥ Space is taken by another app, so voice can’t use it yet." when another app owns the shortcut; and "Type a task and press Return." until the main process has reported voice status.

## Layout

The window has three sizes, set by the main process (`electron/notch-layout.ts`). Closed, the window is exactly the pill: 260px wide (`PILL_WIDTH`) and as tall as the menu bar on a notched Mac (the display's work-area offset), or 32px tall where there is no notch, including Windows. It is centred horizontally at the top of the primary display and re-placed when displays change.

The notch hardware is 179pt wide and 32pt tall (measured with AppKit on a MacBook Air, Mac14,2), leaving an ear of about 40pt on each side. Both ears share one anchor, the ear centre (22px from the outer edge):

- **Left ear:** the pair of eyes, centred vertically and on the ear centre, 4px apart.
- **Right ear:** the status dot, centred vertically and on the ear centre; the voice bars take the same spot while voice is busy.

Captioned, the window is 400 by 92 (`CAPTION_SIZE`); open, 400 by 156 (`OPEN_SIZE`). Both stay centred and flush with the top, and the open panel wins over the caption: the voice result moves into the panel's one line. While the window is wider than the pill, the closed outline is drawn centred inside it, so the morph starts from where the pill was. The eyes and the status dot stay in their ears at normal size: their coordinates shift with the window's growth, so they do not move on screen. The panel's content sits on a 20px inset from each side:

- **Greeting:** top 46, left 20, on the panel inset under the eyes.
- **Shortcut chip:** top 46, right 20.
- **Task box:** top 82, full width between the 20px insets.
- **Hint line:** top 126, full width between the insets, one line; a text button follows the words 8px after them and never shrinks, and the words end in an ellipsis instead.

The voice caption sits at top 42, between 24px insets, centred: below the 32px camera band, two 18px lines at most.

Nothing is placed in the middle 179pt over the camera housing: closed, the middle of the pill is empty; captioned and open, nothing sits in the top 32px of that band.

## Elevation & Depth

Flat. The window is frameless and transparent with no shadow (`hasShadow: false`), and the island has no shadow, border, blur or gradient. Depth comes only from the island being the same black as the hardware: it reads as part of the machine, not as a layer above it. Inside the open panel, the one step of depth is tonal: Raised Black under the task box and chip. The only lines drawn are focus and link marks: the task box's focus ring, a 1px inset of Eye White at 24% (`box-shadow: inset 0 0 0 1px rgb(245 245 243 / 0.24)`); the global keyboard focus outline on the text buttons, 2px Eye White, 3px out; and the text buttons' underline.

### Named Rules
**The Part Of The Machine Rule.** No shadow, border, blur or glow on the island. If it looks like it floats, it is wrong.

## Shapes

The outline is the MacBook notch's own, measured from a photo of the real notch and drawn as one SVG path (`lib/notch-path.ts`) at all three sizes:

- **Flat top** flush with the screen edge.
- **Concave top flares** (6px): a quadratic curve on each side where the screen's rounded corner meets the notch, about 16% of the height.
- **Straight sides.**
- **Rounded bottom corners** (9px): cubic Béziers using the 0.5523 quarter-circle constant, about 24% of the height. On a short pill the radius is capped so it never curves past the flare.

Closed, captioned and open share the same commands in the same order, so the browser can interpolate one into the other with CSS `d`.

Marks inside are soft pills and circles: the eyes are 6 by 10 capsules (3px radius), the dot a 7px circle, the voice bars 2 by 14 (1px radius), the shortcut chip a full capsule (12px radius on 24px), the task box gently rounded (10px radius on 36px).

## Components

### Island
The black notch-shaped fill that is the whole window. Hardware Black, no border, no shadow. At launch it grows sideways out of the notch: a clip-path opens from the notch's width (184px centred) to the full 260px over 560ms on the expo ease, after a 120ms delay.
- **Growing** (to the caption or the panel): the window grows first, then the path morphs to the larger shape (420ms, ease-expo).
- **Shrinking:** the path morphs to the smaller shape first (300ms, ease-out), then the window shrinks (after 320ms, `CLOSE_MOTION_MS`).
- **Triggers:** hover opens after the pointer rests 200ms and closes 450ms after it leaves; clicking the Dock icon opens it pinned with the task box focused; Option+Space never opens it or takes focus (see Voice Bars and Voice Caption); focusing the task box pins it open while typing; Escape closes it and blocks hover until the pointer leaves.

### Eyes (signature)
Two Eye White capsules, 6 by 10 (3px radius), 4px apart, in the left ear. The companion's face.
- **Arrival:** fade in over 260ms, 420ms after launch.
- **Fixed:** they stay in the left ear at 6 by 10, closed and open. No travel, no scaling, no position transition.
- **Blink:** the lids shut fast (70ms to a 0.1 vertical scale) and open softly (160ms, ease-out). One blink every 4 to 7 seconds, the first after 1.5 to 3 seconds. One extra blink acknowledges a submitted task.
- **Glance:** both eyes slide 2px left or right (340ms, ease-in-out) and hold for 0.9 to 1.4 seconds. One glance every 8 to 14 seconds, the first after 3 to 5 seconds. While voice is listening, working out what was said or replying, they glance right, toward the voice bars, and hold.
- **Idle life pauses** while the window is hidden and is off entirely under reduced motion.

### Status Dot
A 7px circle in the right ear; its colour is the status.
- **Live:** Live Green, connected.
- **Idle:** Dim Ink, checking or outside the desktop app.
- **Fault:** Fault Coral, not connected.
- **Arrival:** scales in from 0.3 with a fade (420ms, expo ease, 480ms delay), then sends out one soft ring (900ms, ease-out, 560ms delay; scale 1 to 2.8, opacity 0.5 to 0). The dot is keyed by tone, so this plays once at launch, once per status change and once when the voice bars give the ear back, never on a loop.
- **Open:** stays in the right ear, unchanged; the panel has no status of its own.
- **Voice:** steps aside for the voice bars, then remounts with its arrival and one ring when voice is done.

### Voice Bars
Three Eye White bars, 2 by 14 (1px radius), 2px apart, in the right ear in place of the status dot while voice is starting, listening, working out what was said, or replying. At rest each bar sits at 0.3 of its height.
- **Starting:** from the press until the microphone delivers its first frame, the bars sit flat at rest height: no level, no wave. They show the key was heard without claiming the microphone is open.
- **Listening:** the bars follow the live microphone level (`--level`, 0 to 1, about 30 updates a second): the outer bars at 0.25 + level × 0.55 of their height, the middle bar at 0.3 + level × 0.7, so the middle is tallest. Each change eases over 60ms, linear. After the key is released, recording runs on for 250ms (`TAIL_MS`) so the last word is not cut off, and the bars keep following the level until the speech is being worked out.
- **Transcribing:** the bars rise and fall slowly between 0.35 and full height (900ms, ease-in-out, alternating), out of step at 0, 160 and 320ms delays.
- **Speaking:** the same wave, faster (320ms).
- **Life:** the bars exist only while voice is busy, so the wave never outlives a request.
- **Reduced motion:** no wave; while transcribing and speaking the bars hold still at rest height. While listening they still follow the level, since that is information, not decoration.

### Voice Caption
One or two centred lines of Voice Caption type in Eye White under the notch (top 42, 24px insets, clamped to two lines). The window grows to 400 by 92 and the outline grows down with the same morph as opening; the words fade in once the outline has started to grow (220ms after a 120ms delay) and fade out first (120ms).
- **Heard and replying:** what was heard, in curly quotes, from the moment it is written down until 4 seconds after the reply finishes playing (`CAPTION_MS`).
- **Nothing heard:** "I didn’t catch that." for 1.5 seconds (`NOTHING_HEARD_MS`).
- **Unavailable:** the reason voice can’t run (models missing, microphone denied, microphone lost, engine error) for 4 seconds.
- **Panel wins:** when the panel opens, it takes the window; the caption's words move into the panel's one line, in Eye White. The microphone refusal is the exception: the panel shows "I can’t hear you." and its text button instead of the long sentence.
- **Reduced motion:** the words appear and leave with no fade, and the outline does not morph.

### Task Panel
The open panel's content: greeting, shortcut chip, task box, hint line. Nothing else.
- **Arrival:** fades in over 260ms after a 140ms delay, so the outline has started to grow first; leaves first on close (120ms fade). Hidden from assistive tech and inert while closed.
- **The one line:** Caption type, one line, an ellipsis when it runs long; its words are a `role="status"` region. What it says is set by the Honest Line Rule.

### Text Button
At most one, after the words in the line under the task box: "Enable hold-to-talk" (asks for Accessibility so the shortcut can be held) or "Open microphone settings" (opens the system's microphone privacy page). A real `type="button"`, Label type in Eye White, no fill, no border, underlined 2px below the text.
- **Rest:** underline in Dim Ink.
- **Hover:** underline in Eye White.
- **Focus:** the global keyboard focus outline (2px Eye White, 3px offset, 3px radius).

### Shortcut Chip
A Raised Black capsule (24px tall, 12px radius, 10px side padding) at the panel's top right: a 12px stroked mic icon in Dim Ink, 6px gap, then the shortcut in Eye White Label type. Informational, not a button. Absent until the main process reports the shortcut.

### Task Box
A Raised Black field (36px tall, 10px radius, 12px side padding), no border, Body type in Eye White with a Muted Ink placeholder ("Ask for a task…").
- **Focus:** a faint 1px inset ring of Eye White at 24%; no outline, no glow.
- **Submit:** Return clears the box, swaps the hint for the honest reply in Eye White, and the eyes blink once.

### Motion tokens
Three easings carry every movement: ease-out `cubic-bezier(0.22, 1, 0.36, 1)` for settling and closing, ease-expo `cubic-bezier(0.16, 1, 0.3, 1)` for arrivals and opening, ease-in-out `cubic-bezier(0.76, 0, 0.24, 1)` for moving between two places. All keyframe animation runs only under `prefers-reduced-motion: no-preference`; under `reduce` there is no morph, no glance or blink transition, no idle loop, no voice-bar wave and no caption fade, and the panel only fades.

## Do's and Don'ts

### Do:
- **Do** keep the two eyes in the left ear and the single status dot (or the voice bars) in the right ear, both on the 22px ear centre, at every size: they never travel, grow or hide when the window changes size.
- **Do** keep the island Hardware Black (#000000) on every platform and system appearance.
- **Do** keep the notch's own outline (6px concave flares, 9px rounded bottom) when the pill changes size, and open by morphing that same path.
- **Do** keep the open panel short and calm: greeting, shortcut chip, one task box, one line with at most one text button, inside 400 by 156.
- **Do** keep small text at 4.5:1 or above: Muted Ink is the dimmest a word may be, and Dim Ink is for non-text marks only.
- **Do** keep words in the open panel and the voice caption only, in the system face.
- **Do** keep Raised Black for the task box and the shortcut chip only.
- **Do** keep motion calm and one-shot: emerge once at launch, ring once per status change, morph once per open or close, blink and glance occasionally, and move the voice bars only while voice is busy.
- **Do** open the panel only on hover or from the Dock.
- **Do** turn the morph, idle life, the voice bars' wave and the caption's fade off under reduced motion, leaving only the panel's fade, and pause idle life while the window is hidden.
- **Do** ship the same look on macOS and Windows, with system fonts and no remote fonts or assets.
- **Do** hide the pill over full-screen apps and keep the Dock icon.

### Don't:
- **Don't** put visible text on the resting pill; words under the notch belong to the voice caption only.
- **Don't** add pulsing or looping animation that runs on its own; the voice bars' wave is the only repeat, and only while voice is working out what was said or replying.
- **Don't** let the voice shortcut open the panel or take focus.
- **Don't** let the caption push the panel aside: the open panel always wins, and the voice result moves into its one line.
- **Don't** let the line under the task box wrap: it is one line, and long words end in an ellipsis so the text button stays in view.
- **Don't** move the voice bars before the microphone delivers sound: while starting they sit flat.
- **Don't** introduce a third signal hue beyond Live Green and Fault Coral.
- **Don't** add a shadow, border, blur or glow to the island.
- **Don't** place anything in the middle 179pt over the camera housing (the closed pill's middle, the top 32px of the caption and the open panel).
- **Don't** present planned agent features (doing tasks) as working.
