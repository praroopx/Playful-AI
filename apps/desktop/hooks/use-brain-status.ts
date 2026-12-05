"use client";

import type { BrainStatus } from "@desktop-agent/shared";
import { useEffect, useState } from "react";
import { getDesktopApi } from "@/lib/desktop-api";

/**
 * Whether answers can be fetched (never the key), read when the caller mounts (the task panel remounts on
 * each open). setBrainKey and clearBrainKey answer with the new status: hand it to the setter.
 */
export function useBrainStatus(): [BrainStatus | null, (status: BrainStatus) => void] {
  const [status, setStatus] = useState<BrainStatus | null>(null);
  useEffect(() => {
    let alive = true;
    void getDesktopApi()
      ?.getBrainStatus()
      .then((value) => alive && setStatus(value))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  return [status, setStatus];
}
