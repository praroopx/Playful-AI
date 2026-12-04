import type { AppInfo } from "@desktop-agent/shared";

const MAC_SYMBOLS: Record<string, string> = {
  Alt: "⌥",
  Option: "⌥",
  Shift: "⇧",
  Command: "⌘",
  Cmd: "⌘",
  CommandOrControl: "⌘",
  CmdOrCtrl: "⌘",
  Control: "⌃",
  Ctrl: "⌃",
};
const OTHER_NAMES: Record<string, string> = { CommandOrControl: "Ctrl", CmdOrCtrl: "Ctrl", Control: "Ctrl", Option: "Alt" };

/** An Electron accelerator ("Alt+Space") the way each OS writes it: "⌥ Space" on a Mac, "Alt + Space" elsewhere. */
export function formatAccelerator(accelerator: string, platform: AppInfo["platform"]): string {
  const keys = accelerator.split("+");
  return platform === "darwin"
    ? keys.map((k) => MAC_SYMBOLS[k] ?? k).join(" ")
    : keys.map((k) => OTHER_NAMES[k] ?? k).join(" + ");
}
