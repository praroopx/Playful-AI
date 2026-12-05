type Audio = { samples: Float32Array; sampleRate: number };

/**
 * Remembers the audio of the last `size` sentences, so lines Reze repeats ("I can’t open Spotify yet…",
 * greetings, the no-key reply) play at once instead of waiting about a second for Kokoro. Memory only.
 */
export function cachedSpeech(speak: (text: string) => Promise<Audio>, size = 16): (text: string) => Promise<Audio> {
  const cache = new Map<string, Promise<Audio>>();
  return (text) => {
    const hit = cache.get(text);
    if (hit) {
      cache.delete(text); // move to the newest end
      cache.set(text, hit);
      return hit;
    }
    const made = speak(text);
    cache.set(text, made);
    made.catch(() => cache.get(text) === made && cache.delete(text));
    if (cache.size > size) cache.delete(cache.keys().next().value as string);
    return made;
  };
}
