---
version: 1
slug: "app-page-tsx"
primary_target: "app/page.tsx"
related_targets: ["components/notch"]
---

# Surface: notch pill (the whole renderer for now)

Scope: the pill that extends the notch. Mode: Operate.
Audience and job: power users mid-task in other apps; a glance tells them the agent is alive and connected.
Content: two eyes in the left ear, one status dot in the right ear (green connected, grey checking or not in the desktop app, red error), a screen-reader status line. No panel: the user removed it on 2026-12-05; both ears get real functions later.
Constraints: one look on macOS and Windows; offline; strict CSP, no eval; Dock icon kept; hidden over full-screen apps; calm (the user called the earlier hover panel "too much").

## Direction contract

THESIS: The agent is a quiet presence living in the notch, not a window. Refuses the category default of a menu bar icon with a dropdown.

OWN-WORLD: Hardware black continuous with the notch, the notch's own geometry (flat top, concave flares, rounded bottom), warm white eyes, one live hue for connected and one for faults. Nothing else.

STORY: At launch the pill grows sideways out of the notch, the eyes open and the dot arrives with one soft ring; afterwards the eyes blink and glance now and then, and the dot changes colour when the link changes.

FIRST VIEWPORT: A 260 by menu-bar-height black pill centred on the notch; 6 by 10 eyes centred 22px from the left edge; a 7px dot centred 22px from the right edge.

FORM: pinned by the user, seed: none (pinned). "make the eyes just left side of the notch and like that also in right side Just a dot with color whats happening", "Make it curve Like how the normal notch looks just slightly expanded", "motion in animations properly". Earlier rounds: seed:7704d086abeb45ea, then a bolder and a plain re-roll.

Signature interaction: the launch emergence (clip-path from notch width to full width, expo-out, 560ms) followed by the eyes and the dot's single ring; idle blink every 4-7s, glance every 8-14s, all off under reduced motion.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

## P4 addition (2026-12-06): paused-task card

The open panel has a second state, the paused-task card (340 by 196), and the right ear a still pause mark; both are specified in DESIGN.md (Pause Mark, Paused Card). Recorded decisions: the card never opens by itself, no pause sound, answers "Yes, skip it" / "No, do it again", voice resume deferred to R4/R5, Escape does nothing while paused (Stop ends the task, the close control hides the card). Reached only through the test-only fake task until R4/R5 connect real runs.
