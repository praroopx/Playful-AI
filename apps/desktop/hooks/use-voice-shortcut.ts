"use client";

import type { VoiceShortcut } from "@desktop-agent/shared";
import { useEffect, useState } from "react";
import { getDesktopApi } from "@/lib/desktop-api";

/** The voice shortcut from the main process; null outside Electron or until it answers. */
export function useVoiceShortcut(): VoiceShortcut | null {
  const [shortcut, setShortcut] = useState<VoiceShortcut | null>(null);
  useEffect(() => {
    let alive = true;
    void getDesktopApi()
      ?.getVoiceShortcut()
      .then((value) => alive && setShortcut(value))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  return shortcut;
}
