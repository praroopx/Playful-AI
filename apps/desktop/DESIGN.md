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
rounded:
  eye: "3px"
  notch-flare: "6px"
  notch-bottom: "9px"
  field: "10px"
  chip: "12px"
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
---

# Design System: Playful AI

## Overview

**Creative North Star: "The notch, alive"**

The agent is a quiet presence that lives in the MacBook notch, not a window. Closed, the whole interface is one black island: the notch's own outline, widened just enough to give it two ears. The left ear holds a pair of eyes; the right ear holds one status dot. The closed pill carries no visible text and no chrome. A glance at the top of the screen should tell a power user mid-task that the agent is there and whether it is connected, and nothing more.

Open, the same outline grows down into a short panel (400 by 156): the eyes travel out of the ear to sit beside a one-line greeting, with a voice-shortcut chip, one task box and one line of hint under it. It opens when the pointer rests on the pill, on Option+Space from any app, or from the Dock, and closes when the pointer leaves or on Escape. The panel says plainly what works today and what does not: voice and doing tasks are coming, and asking for a task gets an honest "not yet".

The island is drawn in hardware black so it reads as continuous with the notch itself, on any wallpaper and in light or dark system appearance alike. Colour appears only as signal: warm white for the eyes and words, one live hue for "connected", one fault hue for errors, a dimmed white for everything in between, and one raised black under the task box and the shortcut chip. Motion is calm and rare: the pill grows out of the notch once at launch, the outline morphs open and shut on request, and the eyes blink and glance now and then. There is no continuous animation: no pulsing, spinning or shimmering.

The same look ships on macOS and Windows, works fully offline (system fonts only, no remote assets), and hides itself over full-screen apps.

**Key Characteristics:**
- One surface: a 260-wide, menu-bar-tall black island centred on the notch, which morphs into a 400 by 156 panel on request.
- The notch's own geometry: flat top, concave flares, straight sides, rounded bottom, closed and open.
- Closed: two eyes left, one status dot right, no visible text. Open: eyes, greeting, shortcut chip, task box, one hint line.
- One live hue and one fault hue; everything else is black, raised black or warm white.
- Calm motion: one-shot arrivals, a single path morph, occasional idle life; under reduced motion the panel only fades.

## Colors

A hardware-black island with warm-white marks, one raised black for touchable surfaces, and exactly two signal hues.

### Primary
- **Live Green** (`live-green`): the one live hue. Used only on the status dot when the link to the desktop app is connected.

### Secondary
- **Fault Coral** (`fault-coral`): the one fault hue. Used only on the status dot when the link is in error ("Not connected").

### Neutral
- **Hardware Black** (`hardware-black`): the island fill, closed and open. Pure black so the pill is indistinguishable from the notch hardware it extends.
- **Raised Black** (`raised-black`): one step up from the island. Used only as the fill of the task box and the shortcut chip, so they read as set into the black without a border or shadow.
- **Eye White** (`eye-white`): the eyes, the greeting, the chip label, typed text, the reply line and the focus outline. A slightly warm white, never pure #fff.
- **Muted Ink** (`muted-ink`): Eye White at 60% opacity. Small secondary text only: the hint line and the task box placeholder. 6.8:1 on Hardware Black, 6.4:1 on Raised Black.
- **Dim Ink** (`dim-ink`): Eye White at 42% opacity. Non-text marks only: the status dot while checking or outside the desktop app, and the chip's mic icon (3.8:1 on Raised Black, above the 3:1 icons need).

### Named Rules
**The Two Signals Rule.** One live hue, one fault hue, nothing else. A new state reuses Live Green, Fault Coral or Dim Ink; it never introduces a third hue.

**The Hardware Black Rule.** The island is always #000000, in light and dark system appearance alike. It does not switch themes, tint, or go translucent.

**The One Step Up Rule.** Raised Black is the only surface above the island, and only the task box and the shortcut chip get it. Nothing stacks a third level.

## Typography

**Body Font:** the system stack (-apple-system / SF Pro Text on macOS, Segoe UI Variable on Windows, then system-ui)

**Character:** Plain and native. Words appear only in the open panel, set in the OS's own face so the panel reads as part of the machine; the stack keeps the app offline with no font downloads.

### Hierarchy
- **Title** (600, 17px, 24px line, -0.01em): the greeting "Hi, I’m Playful." Once per panel.
- **Body** (400, 14px): text typed in the task box and its placeholder ("Ask for a task…").
- **Label** (500, 12px): the shortcut chip ("⌥ Space" on a Mac, "Alt + Space" elsewhere, as the OS writes it).
- **Caption** (400, 12px, 18px line): the one hint line under the task box, in Muted Ink; the reply after a task is asked, in Eye White.

### Named Rules
**The Silent Island Rule.** The closed pill shows no visible words. Status is carried by the dot and announced through a screen-reader-only `role="status"` line ("Playful AI: Connected" / "Checking" / "Desktop app only" / "Not connected"). Words live only in the open panel.

**The Honest Line Rule.** The panel never claims a feature that is not built. The hint names the shortcut and says "Voice is coming soon."; asking for a task replies "I can’t do tasks yet. My hands arrive in a later build."; a shortcut owned by another app says so.

## Layout

Closed, the window is exactly the pill: 260px wide (`PILL_WIDTH`) and as tall as the menu bar on a notched Mac (the display's work-area offset), or 32px tall where there is no notch, including Windows. It is centred horizontally at the top of the primary display and re-placed when displays change.

The notch hardware is 179pt wide and 32pt tall (measured with AppKit on a MacBook Air, Mac14,2), leaving an ear of about 40pt on each side. Both ears share one anchor, the ear centre (22px from the outer edge):

- **Left ear:** the pair of eyes, centred vertically and on the ear centre, 4px apart.
- **Right ear:** the status dot, centred vertically and on the ear centre.

Open, the window is 400 by 156 (`OPEN_SIZE`), still centred and flush with the top. While it is wider than the pill, the closed outline is drawn centred inside it, so the morph starts from where the pill was. The panel's content sits on a 20px inset from each side:

- **Eyes:** centred at (38, 58), scaled 1.6x.
- **Greeting:** top 46, left 62, beside the eyes.
- **Shortcut chip:** top 46, right 20.
- **Task box:** top 82, full width between the 20px insets.
- **Hint line:** top 126, full width between the insets.

Nothing is placed in the middle 179pt over the camera housing: closed, the middle of the pill is empty; open, nothing sits in the top 32px of that band.

## Elevation & Depth

Flat. The window is frameless and transparent with no shadow (`hasShadow: false`), and the island has no shadow, border, blur or gradient. Depth comes only from the island being the same black as the hardware: it reads as part of the machine, not as a layer above it. Inside the open panel, the one step of depth is tonal: Raised Black under the task box and chip. The only line drawn anywhere is the task box's focus ring, a 1px inset of Eye White at 24% (`box-shadow: inset 0 0 0 1px rgb(245 245 243 / 0.24)`).

### Named Rules
**The Part Of The Machine Rule.** No shadow, border, blur or glow on the island. If it looks like it floats, it is wrong.

## Shapes

The outline is the MacBook notch's own, measured from a photo of the real notch and drawn as one SVG path (`lib/notch-path.ts`) at both sizes:

- **Flat top** flush with the screen edge.
- **Concave top flares** (6px): a quadratic curve on each side where the screen's rounded corner meets the notch, about 16% of the height.
- **Straight sides.**
- **Rounded bottom corners** (9px): cubic Béziers using the 0.5523 quarter-circle constant, about 24% of the height. On a short pill the radius is capped so it never curves past the flare.

Closed and open share the same commands in the same order, so the browser can interpolate one into the other with CSS `d`.

Marks inside are soft pills and circles: the eyes are 6 by 10 capsules (3px radius), the dot a 7px circle, the shortcut chip a full capsule (12px radius on 24px), the task box gently rounded (10px radius on 36px).

## Components

### Island
The black notch-shaped fill that is the whole window. Hardware Black, no border, no shadow. At launch it grows sideways out of the notch: a clip-path opens from the notch's width (184px centred) to the full 260px over 560ms on the expo ease, after a 120ms delay.
- **Opening:** the window grows to 400 by 156 first, then the path morphs from pill to panel (420ms, ease-expo).
- **Closing:** the path morphs back first (300ms, ease-out), then the window shrinks to the pill (after 320ms).
- **Triggers:** hover opens after the pointer rests 200ms and closes 450ms after it leaves; Option+Space from any app, or clicking the Dock icon, opens it pinned with the task box focused; focusing the task box pins it open while typing; Escape closes it and blocks hover until the pointer leaves.

### Eyes (signature)
Two Eye White capsules, 6 by 10 (3px radius), 4px apart, in the left ear. The companion's face.
- **Arrival:** fade in over 260ms, 420ms after launch.
- **Travel:** when the panel opens they move from the ear to (38, 58) and scale to 1.6x (460ms, ease-expo); they return on close (300ms, ease-out).
- **Blink:** the lids shut fast (70ms to a 0.1 vertical scale) and open softly (160ms, ease-out). One blink every 4 to 7 seconds, the first after 1.5 to 3 seconds. One extra blink acknowledges a submitted task.
- **Glance:** both eyes slide 2px left or right (340ms, ease-in-out) and hold for 0.9 to 1.4 seconds. One glance every 8 to 14 seconds, the first after 3 to 5 seconds.
- **Idle life pauses** while the window is hidden and is off entirely under reduced motion.

### Status Dot
A 7px circle in the right ear; its colour is the status.
- **Live:** Live Green, connected.
- **Idle:** Dim Ink, checking or outside the desktop app.
- **Fault:** Fault Coral, not connected.
- **Arrival:** scales in from 0.3 with a fade (420ms, expo ease, 480ms delay), then sends out one soft ring (900ms, ease-out, 560ms delay; scale 1 to 2.8, opacity 0.5 to 0). The dot is keyed by tone, so this plays once at launch and once per status change, never on a loop.
- **Open:** fades out (160ms) while the panel is open; the panel has no status of its own.

### Task Panel
The open panel's content: greeting, shortcut chip, task box, hint line. Nothing else.
- **Arrival:** fades in over 260ms after a 140ms delay, so the outline has started to grow first; leaves first on close (120ms fade). Hidden from assistive tech and inert while closed.

### Shortcut Chip
A Raised Black capsule (24px tall, 12px radius, 10px side padding) at the panel's top right: a 12px stroked mic icon in Dim Ink, 6px gap, then the shortcut in Eye White Label type. Informational, not a button. Absent until the main process reports the shortcut.

### Task Box
A Raised Black field (36px tall, 10px radius, 12px side padding), no border, Body type in Eye White with a Muted Ink placeholder ("Ask for a task…").
- **Focus:** a faint 1px inset ring of Eye White at 24%; no outline, no glow.
- **Submit:** Return clears the box, swaps the hint for the honest reply in Eye White, and the eyes blink once.

### Motion tokens
Three easings carry every movement: ease-out `cubic-bezier(0.22, 1, 0.36, 1)` for settling and closing, ease-expo `cubic-bezier(0.16, 1, 0.3, 1)` for arrivals and opening, ease-in-out `cubic-bezier(0.76, 0, 0.24, 1)` for moving between two places. All keyframe animation runs only under `prefers-reduced-motion: no-preference`; under `reduce` there is no morph, no eye travel, no glance or blink transition and no idle loop, and the panel only fades.

## Do's and Don'ts

### Do:
- **Do** keep the two eyes in the left ear and the single status dot in the right ear of the closed pill, both on the 22px ear centre.
- **Do** keep the island Hardware Black (#000000) on every platform and system appearance.
- **Do** keep the notch's own outline (6px concave flares, 9px rounded bottom) when the pill changes size, and open by morphing that same path.
- **Do** keep the open panel short and calm: greeting, shortcut chip, one task box, one hint line, inside 400 by 156.
- **Do** keep small text at 4.5:1 or above: Muted Ink is the dimmest a word may be, and Dim Ink is for non-text marks only.
- **Do** keep words in the open panel only, in the system face.
- **Do** keep Raised Black for the task box and the shortcut chip only.
- **Do** keep motion calm and one-shot: emerge once at launch, ring once per status change, morph once per open or close, blink and glance occasionally.
- **Do** turn the morph, eye travel and idle life off under reduced motion, leaving only the panel's fade, and pause idle life while the window is hidden.
- **Do** ship the same look on macOS and Windows, with system fonts and no remote fonts or assets.
- **Do** hide the pill over full-screen apps and keep the Dock icon.

### Don't:
- **Don't** put visible text on the closed pill.
- **Don't** add infinite pulsing or looping animation.
- **Don't** introduce a third signal hue beyond Live Green and Fault Coral.
- **Don't** add a shadow, border, blur or glow to the island.
- **Don't** place anything in the middle 179pt over the camera housing (the closed pill's middle, the open panel's top 32px).
- **Don't** present planned agent features (voice, doing tasks) as working.
