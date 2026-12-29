// Audio worklet: forwards microphone samples to the main thread.
class CymfaceRecorder extends AudioWorkletProcessor {
  process(inputs) {
    const ch = inputs[0]?.[0]
    if (ch) this.port.postMessage(ch.slice(0))
    return true
  }
}
registerProcessor('cymface-recorder', CymfaceRecorder)
