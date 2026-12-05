// Main-process side of the speech engine: runs engine.ts in an Electron utilityProcess so a native
// crash in inference can't take down the notch UI.
import electron from "electron"; // default import: resolved lazily, so Bun tests can load this file
import {
  REQUEST_TIMEOUT_MS,
  modelsRootArg,
  type EngineReply,
  type EngineRequest,
} from "./engine-protocol";

/** The slice of Electron's UtilityProcess this client uses. */
export interface EngineChild {
  postMessage(message: EngineRequest): void;
  on(event: "message", listener: (reply: EngineReply) => void): unknown;
  on(event: "exit", listener: (code: number) => void): unknown;
  kill(): boolean;
}

export type ForkEngine = (entryPath: string, args: string[]) => EngineChild;

const forkUtility: ForkEngine = (entryPath, args) =>
  electron.utilityProcess.fork(entryPath, args, { serviceName: "Playful AI Speech" }) as EngineChild;

type Pending = { resolve: (reply: EngineReply) => void; reject: (error: Error) => void; timer: Timer };
type Payload = { type: "transcribe"; samples: Float32Array } | { type: "speak"; text: string };

export class SpeechEngine {
  private readonly entryPath: string;
  private readonly modelsRoot: string;
  private readonly fork: ForkEngine;
  private readonly timeoutMs: number;
  private child: EngineChild | null = null;
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();

  constructor(options: { entryPath: string; modelsRoot: string; fork?: ForkEngine; timeoutMs?: number }) {
    this.entryPath = options.entryPath;
    this.modelsRoot = options.modelsRoot;
    this.fork = options.fork ?? forkUtility;
    this.timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS;
  }

  async transcribe(samples: Float32Array): Promise<string> {
    const reply = await this.request({ type: "transcribe", samples });
    if (!("text" in reply)) throw new Error("Speech engine sent no text for a transcription");
    return reply.text;
  }

  async speak(text: string): Promise<{ samples: Float32Array; sampleRate: number }> {
    const reply = await this.request({ type: "speak", text });
    if (!("samples" in reply)) throw new Error("Speech engine sent no audio for speech");
    return { samples: reply.samples, sampleRate: reply.sampleRate };
  }

  dispose(): void {
    this.stop("Speech engine was disposed");
  }

  private request(payload: Payload): Promise<EngineReply & { ok: true }> {
    const child = this.ensureChild();
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Speech engine timed out after ${this.timeoutMs} ms (${payload.type})`));
        // A stuck engine would stall every later request, so start over.
        this.stop("Speech engine was restarted after a timeout");
      }, this.timeoutMs);
      this.pending.set(id, {
        timer,
        reject,
        resolve: (reply) => (reply.ok ? resolve(reply) : reject(new Error(reply.error))),
      });
      child.postMessage({ id, ...payload });
    });
  }

  private ensureChild(): EngineChild {
    if (this.child) return this.child;
    const child = this.fork(this.entryPath, [modelsRootArg(this.modelsRoot)]);
    child.on("message", (reply) => {
      const entry = this.pending.get(reply.id);
      if (!entry) return; // late reply to a request that already timed out
      this.pending.delete(reply.id);
      clearTimeout(entry.timer);
      entry.resolve(reply);
    });
    child.on("exit", (code) => {
      if (this.child === child) this.stop(`Speech engine exited unexpectedly (code ${code})`);
    });
    this.child = child;
    return child;
  }

  /** Drops the current child and rejects everything still waiting on it. */
  private stop(reason: string): void {
    const child = this.child;
    this.child = null;
    for (const { reject, timer } of this.pending.values()) {
      clearTimeout(timer);
      reject(new Error(reason));
    }
    this.pending.clear();
    child?.kill();
  }
}
