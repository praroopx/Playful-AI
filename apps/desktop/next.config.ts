import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Electron serves the export from out/ over app:// (see electron/protocol.ts).
  output: "export",
  // Every route becomes <route>/index.html, which is what resolveAppPath expects.
  trailingSlash: true,
  // The image optimizer needs a server; a static export has none.
  images: { unoptimized: true },
  // The dev badge would sit inside the 260x33 notch window.
  devIndicators: false,
  // Stop `next dev` from writing AGENTS.md into the app folder.
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default nextConfig;
