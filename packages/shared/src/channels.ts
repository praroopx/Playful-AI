/**
 * Every IPC channel name lives here so main, preload and renderer can't drift apart.
 * Kept free of zod so the sandboxed preload can import it without bundling a validator.
 */
export const IPC_CHANNELS = {
  getAppInfo: "app:get-info",
} as const;
