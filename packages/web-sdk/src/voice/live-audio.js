class LiveAudio extends AudioWorkletProcessor {
  constructor() {
    super();
    this.samples = new Int16Array(3840);
    this.length = 0;
    this.energy = 0;
    this.finished = false;
    this.port.onmessage = () => {
      this.flush();
      this.finished = true;
      this.port.postMessage({ done: true });
    };
  }

  flush() {
    if (!this.length) return;
    const audio = this.samples.slice(0, this.length).buffer;
    const voiced = Math.sqrt(this.energy / this.length) >= 0.012;
    this.port.postMessage({ audio, voiced, frames: this.length }, [audio]);
    this.length = 0;
    this.energy = 0;
  }

  process(inputs) {
    if (this.finished) return false;
    for (const sample of inputs[0]?.[0] ?? []) {
      this.energy += sample * sample;
      this.samples[this.length++] = Math.round(Math.max(-1, Math.min(1, sample)) * 32767);
      if (this.length === this.samples.length) this.flush();
    }
    return true;
  }
}

registerProcessor('lara-live-audio', LiveAudio);
