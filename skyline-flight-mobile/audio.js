const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/** Lightweight procedural audio: no network-loaded sound assets are required. */
export class FlightAudio {
  constructor() {
    this.context = null;
    this.master = null;
    this.engineGain = null;
    this.windGain = null;
    this.engineOscillators = [];
    this.windSource = null;
    this.initialized = false;
    this.muted = false;
    this.stallTimer = 0;
    this.active = false;
  }

  async unlock() {
    if (!this.initialized) this._initialize();
    if (!this.context) return false;
    try {
      if (this.context.state === "suspended") await this.context.resume();
      return this.context.state === "running";
    } catch {
      return false;
    }
  }

  _initialize() {
    this.initialized = true;
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;

    try {
      this.context = new AudioContextClass();
      this.master = this.context.createGain();
      this.master.gain.value = this.muted ? 0 : 0.62;
      this.master.connect(this.context.destination);

      const engineFilter = this.context.createBiquadFilter();
      engineFilter.type = "lowpass";
      engineFilter.frequency.value = 920;
      engineFilter.Q.value = 0.7;
      this.engineGain = this.context.createGain();
      this.engineGain.gain.value = 0;
      this.engineGain.connect(engineFilter).connect(this.master);

      const frequencies = [48, 96, 144];
      const gains = [0.62, 0.24, 0.1];
      frequencies.forEach((frequency, index) => {
        const oscillator = this.context.createOscillator();
        const gain = this.context.createGain();
        oscillator.type = index === 0 ? "sawtooth" : "triangle";
        oscillator.frequency.value = frequency;
        gain.gain.value = gains[index];
        oscillator.connect(gain).connect(this.engineGain);
        oscillator.start();
        this.engineOscillators.push({ oscillator, gain, ratio: index + 1 });
      });

      const noiseBuffer = this.context.createBuffer(1, this.context.sampleRate * 2, this.context.sampleRate);
      const channel = noiseBuffer.getChannelData(0);
      let previous = 0;
      for (let i = 0; i < channel.length; i += 1) {
        const white = Math.random() * 2 - 1;
        previous = previous * 0.93 + white * 0.07;
        channel[i] = previous;
      }
      this.windSource = this.context.createBufferSource();
      this.windSource.buffer = noiseBuffer;
      this.windSource.loop = true;
      const windFilter = this.context.createBiquadFilter();
      windFilter.type = "bandpass";
      windFilter.frequency.value = 760;
      windFilter.Q.value = 0.55;
      this.windGain = this.context.createGain();
      this.windGain.gain.value = 0;
      this.windSource.connect(windFilter).connect(this.windGain).connect(this.master);
      this.windSource.start();
    } catch (error) {
      console.warn("Audio initialization skipped:", error);
      this.context = null;
    }
  }

  update(dt, flight, active = true) {
    if (!this.context || !this.master || !flight) return;
    this.active = active;
    const now = this.context.currentTime;
    const throttle = clamp(flight.throttleSpool ?? 0, 0, 1);
    const speed = clamp(flight.speed ?? 0, 0, 95);
    const baseFrequency = 42 + throttle * 72 + speed * 0.18;

    for (const item of this.engineOscillators) {
      item.oscillator.frequency.setTargetAtTime(baseFrequency * item.ratio, now, 0.08);
    }
    const engineLevel = active ? 0.035 + throttle * 0.16 : 0.008;
    this.engineGain.gain.setTargetAtTime(engineLevel, now, 0.14);
    this.windGain.gain.setTargetAtTime(active ? clamp((speed - 12) / 80, 0, 1) * 0.16 : 0, now, 0.2);

    if (active && flight.stall) {
      this.stallTimer -= dt;
      if (this.stallTimer <= 0) {
        this.stallTimer = 0.55;
        this.tone(410, 0.13, 0.07, "square");
      }
    } else {
      this.stallTimer = 0;
    }
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    if (!this.master || !this.context) return;
    this.master.gain.setTargetAtTime(this.muted ? 0 : 0.62, this.context.currentTime, 0.05);
  }

  tone(frequency, duration = 0.12, volume = 0.08, type = "sine", delay = 0) {
    if (!this.context || !this.master || this.muted) return;
    try {
      const start = this.context.currentTime + delay;
      const oscillator = this.context.createOscillator();
      const gain = this.context.createGain();
      oscillator.type = type;
      oscillator.frequency.setValueAtTime(frequency, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.001, volume), start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
      oscillator.connect(gain).connect(this.master);
      oscillator.start(start);
      oscillator.stop(start + duration + 0.03);
    } catch {
      // The simulation remains playable when an audio node cannot be created.
    }
  }

  checkpoint() {
    this.tone(660, 0.1, 0.08, "sine");
    this.tone(920, 0.15, 0.07, "sine", 0.09);
  }

  taskUpdate() {
    this.tone(520, 0.09, 0.045, "triangle");
  }

  collision() {
    this.tone(105, 0.24, 0.13, "sawtooth");
  }

  crash() {
    if (!this.context || !this.master || this.muted) return;
    const now = this.context.currentTime;
    try {
      const buffer = this.context.createBuffer(1, Math.floor(this.context.sampleRate * 0.7), this.context.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < data.length; i += 1) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
      const source = this.context.createBufferSource();
      const filter = this.context.createBiquadFilter();
      const gain = this.context.createGain();
      source.buffer = buffer;
      filter.type = "lowpass";
      filter.frequency.setValueAtTime(1200, now);
      filter.frequency.exponentialRampToValueAtTime(100, now + 0.7);
      gain.gain.setValueAtTime(0.24, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.7);
      source.connect(filter).connect(gain).connect(this.master);
      source.start();
    } catch {
      this.collision();
    }
  }

  complete() {
    [523, 659, 784, 1047].forEach((frequency, index) => this.tone(frequency, 0.22, 0.065, "sine", index * 0.12));
  }

  async suspend() {
    try {
      if (this.context?.state === "running") await this.context.suspend();
    } catch {
      // Optional power saving only.
    }
  }

  async resume() {
    try {
      if (this.context?.state === "suspended") await this.context.resume();
    } catch {
      // Mobile browsers may require another user gesture.
    }
  }
}
