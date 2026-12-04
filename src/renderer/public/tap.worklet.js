// Self-test only: reports when each beep in the test clip reaches the audio output.
class BeepTap extends AudioWorkletProcessor {
  quietSamples = 0

  process(inputs) {
    const samples = inputs[0][0]
    if (!samples) {
      this.quietSamples += 128
      return true
    }
    for (let i = 0; i < samples.length; i++) {
      if (Math.abs(samples[i]) > 0.2) {
        // A new beep only after a fifth of a second of quiet.
        if (this.quietSamples > sampleRate / 5) this.port.postMessage(currentTime + i / sampleRate)
        this.quietSamples = 0
      } else {
        this.quietSamples++
      }
    }
    return true
  }
}

registerProcessor('beep-tap', BeepTap)
