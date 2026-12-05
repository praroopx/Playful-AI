# Third-party notices

Playful AI runs speech models and native libraries made by others. This file credits them and names their licences. The full licence texts ship with each package in `node_modules/` and with each model in its folder under `<userData>/models/`.

## Models (downloaded by `bun run voice:models`, not stored in this repository)

### Parakeet TDT 0.6B v2 (speech to text)

- **Credit:** "parakeet-tdt-0.6b-v2" by **NVIDIA**, https://huggingface.co/nvidia/parakeet-tdt-0.6b-v2
- **Licence:** Creative Commons Attribution 4.0 International (CC BY 4.0), https://creativecommons.org/licenses/by/4.0/
- **Changes:** Playful AI uses the int8-quantised ONNX export made by the sherpa-onnx project, `csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8` at revision `84b478d541cdbf0c296a7ab5f1e20a6f8f998114`. Playful AI does not change the model further.
- NVIDIA does not endorse Playful AI.

### Kokoro v1.0 (text to speech)

- **Credit:** Kokoro-82M by hexgrad, https://huggingface.co/hexgrad/Kokoro-82M, exported for sherpa-onnx as `csukuangfj/kokoro-multi-lang-v1_0` at revision `f7b96bb6bef5c5da4d3aa4f4e0498fbbf62dc78b`.
- **Licence:** Apache License 2.0. The `LICENSE` file is installed next to the model.

## Online service

### Groq (AI answers)

- When a Groq key is set, the text of what you say or type, plus the last few messages of the conversation, is sent to GroqCloud (`https://api.groq.com`) under Groq's own terms of service and privacy policy. Audio is never sent.
- The model is `openai/gpt-oss-120b` by OpenAI, released under the Apache License 2.0 and hosted by Groq.

### Zhipu Z.ai (backup answers, optional)

- Only when both a Groq key and a GLM key are set, and Groq fails before it starts answering (rate limit, server error, timeout), the same text goes to Z.ai (`https://api.z.ai`, Zhipu's international API) under Z.ai's terms. Its API data-processing terms say content is not stored and is processed in Singapore; they do not say whether it is used for training.
- The model is `glm-4.7-flash`, listed as free on docs.z.ai (checked 2026-12-05).

## Native libraries (npm packages)

| Package | Licence | What it does here |
| --- | --- | --- |
| `sherpa-onnx-node` 2.0.3 and its platform package (for example `sherpa-onnx-darwin-arm64`) | Apache-2.0 (k2-fsa/sherpa-onnx) | Runs Parakeet and Kokoro |
| ONNX Runtime (`libonnxruntime`, shipped inside the sherpa-onnx platform package) | MIT (Microsoft) | The inference engine under sherpa-onnx |
| `uiohook-napi` 1.5.5 | MIT (Alexander Drozdov) | Global key-release events for hold-to-talk |
| `libuiohook` (compiled into `uiohook-napi`) | **LGPL-3.0-or-later** (Alexander Barker) | Its source ships in `node_modules/uiohook-napi/libuiohook/`. Before Playful AI is distributed, check the LGPL's conditions for a library linked into a native addon. |

Other dependencies (Electron, Next.js, React, Zod and their own dependencies) carry their licences in their packages.
