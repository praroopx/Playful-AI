"use client";

import { useEffect, useState } from "react";
import { loadAppInfo, type AppInfoState } from "@/lib/app-info";
import { getDesktopApi } from "@/lib/desktop-api";

export function useAppInfo(): AppInfoState {
  const [state, setState] = useState<AppInfoState>({ status: "loading" });
  useEffect(() => {
    let alive = true;
    void loadAppInfo(getDesktopApi()).then((next) => alive && setState(next));
    return () => {
      alive = false;
    };
  }, []);
  return state;
}
