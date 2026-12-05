"use client";

import type { VoiceStatus } from "@desktop-agent/shared";
import { useEffect, useState } from "react";
import { getDesktopApi } from "@/lib/desktop-api";

/** Voice setup from the main process, re-read each time `refresh` changes (say, the panel opens); null outside Electron or until it answers. */
export function useVoiceStatus(refresh: unknown): VoiceStatus | null {
  const [status, setStatus] = useState<VoiceStatus | null>(null);
  useEffect(() => {
    let alive = true;
    void getDesktopApi()
      ?.getVoiceStatus()
      .then((value) => alive && setStatus(value))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [refresh]);
  return status;
}
