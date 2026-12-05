import {
  AppInfoSchema,
  IPC_CHANNELS,
  NotchModeSchema,
  VoiceAudioChunkSchema,
  VoiceStatusSchema,
  parseInput,
  type AppInfo,
  type NotchMode,
  type VoiceStatus,
} from "@desktop-agent/shared";
import { app, ipcMain, type IpcMainEvent, type IpcMainInvokeEvent } from "electron";
import { isAllowedOrigin } from "./security";

type Handlers = {
  /** Shortcut, hold/toggle mode and model state, read when the renderer asks. */
  voiceStatus(): VoiceStatus;
  /** Size the notch window for the closed pill, the voice caption or the open panel. */
  setNotchMode(mode: NotchMode): void;
  /** One validated chunk of 16 kHz microphone audio. */
  voiceAudio(chunk: Float32Array): void;
  /** The renderer sent its last chunk; resolves once the turn is transcribed. */
  voiceAudioEnd(): Promise<void>;
};

/**
 * Every handler checks the sender's origin first, then validates its input with
 * `parseInput(schema, value)` from @desktop-agent/shared before using it.
 */
export function registerIpcHandlers(appOrigin: string, handlers: Handlers): void {
  const trusted = (event: IpcMainInvokeEvent | IpcMainEvent) => isAllowedOrigin(event.senderFrame?.url, appOrigin);
  const assertTrusted = (event: IpcMainInvokeEvent) => {
    if (!trusted(event)) throw new Error("Blocked IPC call from an untrusted sender");
  };

  ipcMain.handle(IPC_CHANNELS.getAppInfo, (event): AppInfo => {
    assertTrusted(event);
    return AppInfoSchema.parse({
      name: app.getName(),
      version: app.getVersion(),
      platform: process.platform,
      electron: process.versions.electron,
    });
  });

  ipcMain.handle(IPC_CHANNELS.getVoiceStatus, (event): VoiceStatus => {
    assertTrusted(event);
    return VoiceStatusSchema.parse(handlers.voiceStatus());
  });

  ipcMain.handle(IPC_CHANNELS.setNotchMode, (event, value: unknown) => {
    assertTrusted(event);
    handlers.setNotchMode(parseInput(NotchModeSchema, value));
  });

  // Fire-and-forget, so a bad chunk is dropped (with a log line) instead of throwing back to the page.
  ipcMain.on(IPC_CHANNELS.voiceAudio, (event, value: unknown) => {
    if (!trusted(event)) return;
    const chunk = VoiceAudioChunkSchema.safeParse(value);
    if (chunk.success) handlers.voiceAudio(chunk.data);
    else console.warn("dropped an invalid voice audio chunk");
  });

  ipcMain.handle(IPC_CHANNELS.voiceAudioEnd, (event) => {
    assertTrusted(event);
    return handlers.voiceAudioEnd();
  });
}
