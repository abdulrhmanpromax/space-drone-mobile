/**
 * Realistic procedural Web Audio engine for dual-rotor drone hum, wind turbulence,
 * target lock-on tone, missile ignition whoosh, and deep tactical explosions.
 */
class DroneAudioEngine {
  private ctx: AudioContext | null = null;
  private rotorOscA: OscillatorNode | null = null;
  private rotorOscB: OscillatorNode | null = null;
  private rotorGain: GainNode | null = null;
  private rotorFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private started = false;
  public muted = false;

  public unlock(): void {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    if (!this.started && this.ctx.state === 'running') {
      this.initContinuousNodes();
    }
  }

  private initContinuousNodes(): void {
    if (!this.ctx || this.started) return;
    this.started = true;

    const len = this.ctx.sampleRate * 2;
    this.noiseBuffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = this.noiseBuffer.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    this.rotorOscA = this.ctx.createOscillator();
    this.rotorOscB = this.ctx.createOscillator();
    this.rotorOscA.type = 'triangle';
    this.rotorOscB.type = 'sawtooth';
    this.rotorOscA.frequency.value = 88;
    this.rotorOscB.frequency.value = 176.5;

    const oscBGain = this.ctx.createGain();
    oscBGain.gain.value = 0.24;

    this.rotorFilter = this.ctx.createBiquadFilter();
    this.rotorFilter.type = 'lowpass';
    this.rotorFilter.frequency.value = 320;
    this.rotorFilter.Q.value = 1.5;

    this.rotorGain = this.ctx.createGain();
    this.rotorGain.gain.value = 0;

    this.rotorOscA.connect(this.rotorFilter);
    this.rotorOscB.connect(oscBGain).connect(this.rotorFilter);
    this.rotorFilter.connect(this.rotorGain).connect(this.ctx.destination);

    this.rotorOscA.start();
    this.rotorOscB.start();

    const windNoise = this.ctx.createBufferSource();
    windNoise.buffer = this.noiseBuffer;
    windNoise.loop = true;

    this.windFilter = this.ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 460;
    this.windFilter.Q.value = 0.85;

    this.windGain = this.ctx.createGain();
    this.windGain.gain.value = 0;

    windNoise.connect(this.windFilter).connect(this.windGain).connect(this.ctx.destination);
    windNoise.start();
  }

  public updateFlightAudio(throttle: number, speedNorm: number, isTurbo: boolean): void {
    if (!this.ctx || !this.started) {
      if (this.ctx?.state === 'running') this.initContinuousNodes();
      return;
    }

    const now = this.ctx.currentTime;
    if (this.muted || this.ctx.state !== 'running') {
      this.rotorGain?.gain.setTargetAtTime(0, now, 0.08);
      this.windGain?.gain.setTargetAtTime(0, now, 0.08);
      return;
    }

    const t = Math.max(0, Math.min(1.6, throttle + speedNorm * 0.35 + (isTurbo ? 0.35 : 0)));
    const baseFreq = 84 + t * 68;
    this.rotorOscA?.frequency.setTargetAtTime(baseFreq, now, 0.07);
    this.rotorOscB?.frequency.setTargetAtTime(baseFreq * 2.01, now, 0.07);
    this.rotorFilter?.frequency.setTargetAtTime(260 + t * 400, now, 0.08);
    this.rotorGain?.gain.setTargetAtTime(0.028 + t * 0.028, now, 0.1);

    this.windFilter?.frequency.setTargetAtTime(300 + speedNorm * 950, now, 0.1);
    this.windGain?.gain.setTargetAtTime(Math.min(0.06, speedNorm * 0.05), now, 0.1);
  }

  public playMissileLaunch(): void {
    if (this.muted || !this.ctx || this.ctx.state !== 'running' || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    // Rocket ignition whoosh
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1400, now);
    filter.frequency.exponentialRampToValueAtTime(360, now + 0.45);
    filter.Q.value = 1.2;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.24, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.48);
    noise.connect(filter).connect(gain).connect(this.ctx.destination);
    noise.start(now);
    noise.stop(now + 0.5);

    // Sharp pneumatic pylon release
    const osc = this.ctx.createOscillator();
    const oGain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.exponentialRampToValueAtTime(140, now + 0.18);
    oGain.gain.setValueAtTime(0.11, now);
    oGain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
    osc.connect(oGain).connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.22);
  }

  public playExplosion(intensity = 1): void {
    if (this.muted || !this.ctx || this.ctx.state !== 'running' || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    const sub = this.ctx.createOscillator();
    const sGain = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(115, now);
    sub.frequency.exponentialRampToValueAtTime(24, now + 0.65);
    sGain.gain.setValueAtTime(0.32 * intensity, now);
    sGain.gain.exponentialRampToValueAtTime(0.001, now + 0.72);
    sub.connect(sGain).connect(this.ctx.destination);
    sub.start(now);
    sub.stop(now + 0.75);

    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1500, now);
    filter.frequency.exponentialRampToValueAtTime(95, now + 0.9);
    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.32 * intensity, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.95);
    noise.connect(filter).connect(nGain).connect(this.ctx.destination);
    noise.start(now);
    noise.stop(now + 1.0);
  }

  public playLockBeep(): void {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1180, now);
    gain.gain.setValueAtTime(0.035, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    osc.connect(gain).connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.07);
  }

  public playRingChime(comboIndex: number): void {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const scale = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5];
    const freq = scale[comboIndex % scale.length];
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(freq * 1.5, now + 0.16);
    gain.gain.setValueAtTime(0.1, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
    osc.connect(gain).connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.38);
  }

  public playUiBeep(freq = 660): void {
    if (this.muted) return;
    this.unlock();
    if (!this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.05, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    osc.connect(gain).connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.09);
  }
}

export const droneAudio = new DroneAudioEngine();
