import { z } from "zod";

// Every schema imports z from here, so this runs before any schema exists. Zod otherwise probes for
// code generation with `new Function("")` when an object schema is defined; the renderer's CSP blocks
// that (correctly) but reports a violation on every load. jitless also means no generated parser code
// in main. Do not "fix" the violation by allowing 'unsafe-eval'.
z.config({ jitless: true });

export { z };
