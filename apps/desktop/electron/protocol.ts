import { net, protocol } from "electron";
import { pathToFileURL } from "node:url";
import { notFoundPath, resolveAppPath } from "./resolve-app-path";
import { CONTENT_SECURITY_POLICY } from "./security";

export const APP_SCHEME = "app";

/** Must run before `app.whenReady()`: makes app:// behave like https (origins, fetch, relative URLs). */
export function registerAppScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
  ]);
}

/** Reads one file from disk; null when it does not exist. Every response carries the CSP. */
async function serveFile(file: string, status: number): Promise<Response | null> {
  try {
    const response = await net.fetch(pathToFileURL(file).toString());
    const headers = new Headers(response.headers);
    headers.set("Content-Security-Policy", CONTENT_SECURITY_POLICY);
    return new Response(response.body, { status, headers });
  } catch {
    return null;
  }
}

/** Serves the Next static export in `outDir`. Unknown routes and blocked paths get 404.html with status 404. */
export function handleAppProtocol(outDir: string): void {
  const notFound = notFoundPath(outDir);
  protocol.handle(APP_SCHEME, async (request) => {
    const file = resolveAppPath(new URL(request.url).pathname, outDir);
    return (
      (file !== notFound && (await serveFile(file, 200))) ||
      (await serveFile(notFound, 404)) ||
      new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain" } })
    );
  });
}
