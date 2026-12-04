---
name: Playful AI
description: A quiet agent that lives in the MacBook notch, not a window.
colors:
  hardware-black: "#000000"
  eye-white: "#f5f5f3"
  dim-ink: "rgb(245 245 243 / 0.42)"
  live-green: "#32d74b"
  fault-coral: "#ff6b5e"
typography:
  body:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"SF Pro Text\", \"Segoe UI Variable Text\", \"Segoe UI\", system-ui, sans-serif"
rounded:
  eye: "3px"
  notch-flare: "6px"
  notch-bottom: "9px"
  dot: "50%"
spacing:
  eye-gap: "4px"
  ear-centre: "22px"
components:
  island:
    backgroundColor: "{colors.hardware-black}"
    rounded: "{rounded.notch-bottom}"
    width: "260px"
    height: "32px"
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
---

# Design System: Playful AI

## Overview

**Creative North Star: "The notch, alive"**

The agent is a quiet presence that lives in the MacBook notch, not a window. The whole interface is one black island: the notch's own outline, widened just enough to give it two ears. The left ear holds a pair of eyes; the right ear holds one status dot. There is no visible text, no panel, no chrome. A glance at the top of the screen should tell a power user mid-task that the agent is there and whether it is connected, and nothing more.

The island is drawn in hardware black so it reads as continuous with the notch itself, on any wallpaper and in light or dark system appearance alike. Colour appears only as signal: warm white for the eyes, one live hue for "connected", one fault hue for errors, and a dimmed white for everything in between. Motion is calm and rare: the pill grows out of the notch once at launch, then the eyes blink and glance now and then. There is no continuous animation: no pulsing, spinning or shimmering, only brief occasional blinks and glances.

The same look ships on macOS and Windows, works fully offline (system fonts only, no remote assets), and hides itself over full-screen apps.

**Key Characteristics:**
- One surface: a 260-wide, menu-bar-tall black island centred on the notch.
- The notch's own geometry: flat top, concave flares, straight sides, rounded bottom.
- Two eyes left, one status dot right; no visible text.
- One live hue and one fault hue; everything else is black or warm white.
- Calm, one-shot motion; idle life is occasional and fully off under reduced motion.

## Colors

A hardware-black island with warm-white marks and exactly two signal hues.

### Primary
- **Live Green** (`live-green`): the one live hue. Used only on the status dot when the link to the desktop app is connected.

### Secondary
- **Fault Coral** (`fault-coral`): the one fault hue. Used only on the status dot when the link is in error ("Not connected").

### Neutral
- **Hardware Black** (`hardware-black`): the island fill. Pure black so the pill is indistinguishable from the notch hardware it extends.
- **Eye White** (`eye-white`): the eyes, the base ink colour and the focus outline. A slightly warm white, never pure #fff.
- **Dim Ink** (`dim-ink`): Eye White at 42% opacity. The status dot while checking, or when the page runs outside the desktop app.

### Named Rules
**The Two Signals Rule.** One live hue, one fault hue, nothing else. A new state reuses Live Green, Fault Coral or Dim Ink; it never introduces a third hue.

**The Hardware Black Rule.** The island is always #000000, in light and dark system appearance alike. It does not switch themes, tint, or go translucent.

## Typography

**Body Font:** the system stack (-apple-system / SF Pro Text on macOS, Segoe UI Variable on Windows, then system-ui)

**Character:** Invisible by design. No text renders on the island; the stack exists for the screen-reader status line and any future text, and keeps the app offline with no font downloads.

### Named Rules
**The Silent Island Rule.** The pill shows no visible words. Status is carried by the dot and announced through a screen-reader-only `role="status"` line ("Playful AI: Connected" / "Checking" / "Desktop app only" / "Not connected").

## Layout

The window is exactly the pill: 260px wide (`PILL_WIDTH`) and as tall as the menu bar on a notched Mac (the display's work-area offset), or 32px tall where there is no notch, including Windows. It is centred horizontally at the top of the primary display and re-placed when displays change.

The notch hardware covers roughly the middle 185px, leaving an ear of about 37px on each side. Both ears share one anchor, the ear centre (22px from the outer edge):

- **Left ear:** the pair of eyes, centred vertically and on the ear centre, 4px apart.
- **Right ear:** the status dot, centred vertically and on the ear centre.

Nothing is placed in the middle 185px; the camera housing sits there.

## Elevation & Depth

Flat. The window is frameless and transparent with no shadow (`hasShadow: false`), and the island has no shadow, border, blur or gradient. Depth comes only from the island being the same black as the hardware: it reads as part of the machine, not as a layer above it.

### Named Rules
**The Part Of The Machine Rule.** No shadow, border, blur or glow on the island. If it looks like it floats, it is wrong.

## Shapes

The outline is the MacBook notch's own, measured from a photo of the real notch and drawn as an SVG path (`lib/notch-path.ts`):

- **Flat top** flush with the screen edge.
- **Concave top flares** (6px): a quadratic curve on each side where the screen's rounded corner meets the notch, about 16% of the height.
- **Straight sides.**
- **Rounded bottom corners** (9px): cubic Béziers using the 0.5523 quarter-circle constant, about 24% of the height. On a short pill the radius is capped so it never curves past the flare.

Marks inside are soft pills and circles: the eyes are 6 by 10 capsules (3px radius), the dot a 7px circle.

## Components

### Island
The black notch-shaped fill that is the whole window. Hardware Black, no border, no shadow. At launch it grows sideways out of the notch: a clip-path opens from the notch's width (184px centred) to the full 260px over 560ms on the expo ease, after a 120ms delay.

### Eyes (signature)
Two Eye White capsules, 6 by 10 (3px radius), 4px apart, in the left ear. The companion's face.
- **Arrival:** fade in over 260ms, 420ms after launch.
- **Blink:** the lids shut fast (70ms to a 0.1 vertical scale) and open softly (160ms, ease-out). One blink every 4 to 7 seconds, the first after 1.5 to 3 seconds.
- **Glance:** both eyes slide 2px left or right (340ms, ease-in-out) and hold for 0.9 to 1.4 seconds. One glance every 8 to 14 seconds, the first after 3 to 5 seconds.
- **Idle life pauses** while the window is hidden and is off entirely under reduced motion.

### Status Dot
A 7px circle in the right ear; its colour is the status.
- **Live:** Live Green, connected.
- **Idle:** Dim Ink, checking or outside the desktop app.
- **Fault:** Fault Coral, not connected.
- **Arrival:** scales in from 0.3 with a fade (420ms, expo ease, 480ms delay), then sends out one soft ring (900ms, ease-out, 560ms delay; scale 1 to 2.8, opacity 0.5 to 0). The dot is keyed by tone, so this plays once at launch and once per status change, never on a loop.

### Motion tokens
Three easings carry every movement: ease-out `cubic-bezier(0.22, 1, 0.36, 1)` for settling, ease-expo `cubic-bezier(0.16, 1, 0.3, 1)` for arrivals, ease-in-out `cubic-bezier(0.76, 0, 0.24, 1)` for moving between two places. All keyframe animation runs only under `prefers-reduced-motion: no-preference`; under `reduce` the eye transitions are disabled and the idle loop does not start.

## Do's and Don'ts

### Do:
- **Do** keep the two eyes in the left ear and the single status dot in the right ear, both on the 22px ear centre.
- **Do** keep the island Hardware Black (#000000) on every platform and system appearance.
- **Do** keep the notch's own outline (6px concave flares, 9px rounded bottom) when the pill changes size.
- **Do** keep motion calm and one-shot: emerge once at launch, ring once per status change, blink and glance occasionally.
- **Do** turn all animation off under reduced motion and pause idle life while the window is hidden.
- **Do** ship the same look on macOS and Windows, with system fonts and no remote fonts or assets.
- **Do** hide the pill over full-screen apps and keep the Dock icon.

### Don't:
- **Don't** add an expanding panel or hover dropdown for now: the user removed it ("Remove all this We dont want it now"), and earlier called its eager hover-opening and focus outline "too much".
- **Don't** add infinite pulsing or looping animation.
- **Don't** introduce a third signal hue beyond Live Green and Fault Coral.
- **Don't** add a shadow, border, blur or glow to the island.
- **Don't** put visible text on the island.
- **Don't** place anything in the middle 185px over the camera housing.
- **Don't** present planned agent features as working.
