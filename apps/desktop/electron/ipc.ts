import {
  AppInfoSchema,
  IPC_CHANNELS,
  NotchModeSchema,
  VoiceAccessRequestSchema,
  VoiceAudioChunkSchema,
  VoiceStatusSchema,
  VoiceTurnSchema,
  parseInput,
  type AppInfo,
  type NotchMode,
  type VoiceAccessRequest,
  type VoiceStatus,
} from "@desktop-agent/shared";
import { app, ipcMain, type IpcMainEvent, type IpcMainInvokeEvent } from "electron";
import { isAllowedOrigin } from "./security";

type Handlers = {
  /** Shortcut, hold/toggle mode and model state, read when the renderer asks. */
  voiceStatus(): VoiceStatus;
  /** Size the notch window for the closed pill, the voice caption or the open panel. */
  setNotchMode(mode: NotchMode): void;
  /** One validated chunk of 16 kHz microphone audio for `turn`. */
  voiceAudio(turn: number, chunk: Float32Array): void;
  /** The renderer sent `turn`'s last chunk; resolves once the turn is transcribed. */
  voiceAudioEnd(turn: number): Promise<void>;
  /** The renderer could not capture `turn`; end it. */
  voiceCancel(turn: number): void;
  /** Open the Accessibility prompt or the microphone privacy settings. */
  voiceRequestAccess(request: VoiceAccessRequest): void;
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
  ipcMain.on(IPC_CHANNELS.voiceAudio, (event, turn: unknown, value: unknown) => {
    if (!trusted(event)) return;
    const id = VoiceTurnSchema.safeParse(turn);
    const chunk = VoiceAudioChunkSchema.safeParse(value);
    if (id.success && chunk.success) handlers.voiceAudio(id.data, chunk.data);
    else console.warn("dropped an invalid voice audio chunk");
  });

  ipcMain.handle(IPC_CHANNELS.voiceAudioEnd, (event, turn: unknown) => {
    assertTrusted(event);
    return handlers.voiceAudioEnd(parseInput(VoiceTurnSchema, turn));
  });

  ipcMain.handle(IPC_CHANNELS.voiceCancel, (event, turn: unknown) => {
    assertTrusted(event);
    handlers.voiceCancel(parseInput(VoiceTurnSchema, turn));
  });

  ipcMain.handle(IPC_CHANNELS.voiceRequestAccess, (event, request: unknown) => {
    assertTrusted(event);
    handlers.voiceRequestAccess(parseInput(VoiceAccessRequestSchema, request));
  });
}
