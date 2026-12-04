import { net, protocol } from "electron";
import { pathToFileURL } from "node:url";
import { resolveAppPath } from "./resolve-app-path";
import { CONTENT_SECURITY_POLICY } from "./security";

export const APP_SCHEME = "app";

/** Must run before `app.whenReady()`: makes app:// behave like https (origins, fetch, relative URLs). */
export function registerAppScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
  ]);
}

/** Serves the Next static export in `outDir`; every response carries the production CSP. */
export function handleAppProtocol(outDir: string): void {
  protocol.handle(APP_SCHEME, async (request) => {
    const file = resolveAppPath(new URL(request.url).pathname, outDir);
    try {
      const response = await net.fetch(pathToFileURL(file).toString());
      const headers = new Headers(response.headers);
      headers.set("Content-Security-Policy", CONTENT_SECURITY_POLICY);
      return new Response(response.body, { status: response.status, headers });
    } catch {
      // resolveAppPath never touches disk, so a missing file only shows up here.
      return new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain" } });
    }
  });
}
