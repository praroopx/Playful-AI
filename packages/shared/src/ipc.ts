import { z } from "zod";

export { IPC_CHANNELS } from "./channels";

export const AppInfoSchema = z.object({
  name: z.string(),
  version: z.string(),
  platform: z.enum(["darwin", "win32", "linux"]),
  electron: z.string(),
});

export type AppInfo = z.infer<typeof AppInfoSchema>;

/** The API the preload exposes to the renderer as `window.api`. */
export type DesktopApi = {
  getAppInfo(): Promise<AppInfo>;
};

/** Validates data arriving over IPC; the renderer is untrusted, so main calls this before any handler logic. */
export function parseInput<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new Error(`Invalid IPC input: ${z.prettifyError(result.error)}`);
  }
  return result.data;
}
