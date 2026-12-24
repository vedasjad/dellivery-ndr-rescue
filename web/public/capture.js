class Capture extends AudioWorkletProcessor {
  constructor() {
    super()
    this.block = new Float32Array(Math.round(sampleRate / 50))
    this.filled = 0
  }
  process(inputs) {
    const input = inputs[0]?.[0]
    if (!input) return true
    for (const sample of input) {
      this.block[this.filled] = sample
      this.filled += 1
      if (this.filled === this.block.length) {
        this.port.postMessage(this.block.slice(0))
        this.filled = 0
      }
    }
    return true
  }
}
registerProcessor('capture', Capture)
