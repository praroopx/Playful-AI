"use client";

import { useEffect, useState } from "react";

const between = (min: number, max: number) => min + Math.random() * (max - min);

/**
 * The companion's idle behaviour: a blink every 4-7s and a sideways glance every 8-14s.
 * Off under reduced motion and while the window is hidden, so it never runs unseen.
 */
export function useIdleLife(enabled: boolean): { blinking: boolean; glance: number } {
  const [blinking, setBlinking] = useState(false);
  const [glance, setGlance] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const after = (ms: number, run: () => void) => timers.push(setTimeout(run, ms));

    const blink = () => {
      if (!document.hidden) {
        setBlinking(true);
        after(130, () => setBlinking(false));
      }
      after(between(4000, 7000), blink);
    };
    const look = () => {
      if (!document.hidden) {
        setGlance(Math.random() < 0.5 ? -1 : 1);
        after(between(900, 1400), () => setGlance(0));
      }
      after(between(8000, 14000), look);
    };

    after(between(1500, 3000), blink);
    after(between(3000, 5000), look);
    return () => timers.forEach(clearTimeout);
  }, [enabled]);

  return { blinking: enabled && blinking, glance: enabled ? glance : 0 };
}
