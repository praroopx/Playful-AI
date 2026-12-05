/* global AudioWorkletProcessor, registerProcessor */
// Posts a copy of channel 0 of every input frame to the renderer (see hooks/use-voice.ts).
class PcmCapture extends AudioWorkletProcessor {
  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (channel && channel.length > 0) {
      const frame = channel.slice();
      this.port.postMessage(frame, [frame.buffer]);
    }
    return true;
  }
}

registerProcessor("pcm-capture", PcmCapture);
