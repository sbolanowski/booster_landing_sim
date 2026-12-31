/**
 * Zero-asset procedural WebAudio synthesizer for Falcon 9 aerospace acoustics:
 * - 9-Merlin sub-bass roar & crackle dynamically low-pass filtered by atmospheric density
 *   (attenuating smoothly to absolute vacuum silence above ~75 km)
 * - Authentic twin Falcon 9 sonic boom ("BOOM-BOOM", ~115 ms apart) when decelerating through Mach 1
 * - Crisp band-pass cold-gas N2 RCS thruster hiss
 * - Aerospace landing-leg lock chime & major mission phase callout tones/voice
 */

export interface AudioTelemetryInput {
  simTimeS: number;
  runId: string;
  altitudeM: number;
  vzMps: number;
  mach: number;
  dynamicPressureKpa: number;
  throttle: number;
  activeEngines: number;
  mvacThrottle: number;
  rcsLevel: number;
  legsLocked: boolean;
  reentryPhase: string;
  isPlaying: boolean;
}

export class AerospaceAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private merlinFilter: BiquadFilterNode | null = null;
  private merlinGain: GainNode | null = null;
  private subOsc: OscillatorNode | null = null;
  private subGain: GainNode | null = null;
  private aeroFilter: BiquadFilterNode | null = null;
  private aeroGain: GainNode | null = null;
  private rcsGain: GainNode | null = null;

  private enabled = false;
  private initialized = false;
  private lastRunId = "";
  private lastSimTimeS = -1;
  private lastMach = 0;
  private lastLegsLocked = false;
  private lastCalloutKey = "";
  private lastBoomWallMs = 0;
  private lastCalloutWallMs = 0;

  private ensureContext(): boolean {
    if (typeof window === "undefined") return false;
    if (this.initialized && this.ctx) return true;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return false;

    const ctx = new AudioCtx();
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -14;
    compressor.knee.value = 18;
    compressor.ratio.value = 6;
    compressor.attack.value = 0.005;
    compressor.release.value = 0.12;

    const masterGain = ctx.createGain();
    masterGain.gain.value = 0.0;
    compressor.connect(masterGain);
    masterGain.connect(ctx.destination);

    // 1. Procedural 3-second brown/pink-weighted rocket exhaust noise buffer
    const sr = ctx.sampleRate;
    const len = sr * 3;
    const rocketBuf = ctx.createBuffer(1, len, sr);
    const rocketData = rocketBuf.getChannelData(0);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.055;
      b2 = 0.92 * b2 + white * 0.14;
      // Subtle supersonic rocket crackle transients
      const crackle = Math.random() > 0.996 ? (Math.random() * 2 - 1) * 0.85 : 0;
      rocketData[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2) * 1.45 + crackle));
    }

    const merlinSrc = ctx.createBufferSource();
    merlinSrc.buffer = rocketBuf;
    merlinSrc.loop = true;

    const merlinFilter = ctx.createBiquadFilter();
    merlinFilter.type = "lowpass";
    merlinFilter.frequency.value = 260;
    merlinFilter.Q.value = 0.85;

    const merlinGain = ctx.createGain();
    merlinGain.gain.value = 0.0;
    merlinSrc.connect(merlinFilter);
    merlinFilter.connect(merlinGain);
    merlinGain.connect(compressor);
    merlinSrc.start();

    // Parallel deep sub-bass rumble oscillator (42 Hz Merlin combustion throb)
    const subOsc = ctx.createOscillator();
    subOsc.type = "triangle";
    subOsc.frequency.value = 42;
    const subFilter = ctx.createBiquadFilter();
    subFilter.type = "lowpass";
    subFilter.frequency.value = 110;
    const subGain = ctx.createGain();
    subGain.gain.value = 0.0;
    subOsc.connect(subFilter);
    subFilter.connect(subGain);
    subGain.connect(compressor);
    subOsc.start();

    // 2. White-noise buffer shared by aerodynamic airflow hiss & cold-gas N2 RCS jets
    const whiteBuf = ctx.createBuffer(1, sr * 2, sr);
    const whiteData = whiteBuf.getChannelData(0);
    for (let i = 0; i < whiteData.length; i++) {
      whiteData[i] = Math.random() * 2 - 1;
    }

    // Dynamic pressure aerodynamic rush (Max-Q / hypersonic reentry wind)
    const aeroSrc = ctx.createBufferSource();
    aeroSrc.buffer = whiteBuf;
    aeroSrc.loop = true;
    const aeroFilter = ctx.createBiquadFilter();
    aeroFilter.type = "bandpass";
    aeroFilter.frequency.value = 420;
    aeroFilter.Q.value = 0.7;
    const aeroGain = ctx.createGain();
    aeroGain.gain.value = 0.0;
    aeroSrc.connect(aeroFilter);
    aeroFilter.connect(aeroGain);
    aeroGain.connect(compressor);
    aeroSrc.start();

    // Cold-gas Nitrogen (N2) RCS thruster crisp hiss
    const rcsSrc = ctx.createBufferSource();
    rcsSrc.buffer = whiteBuf;
    rcsSrc.loop = true;
    const rcsBand = ctx.createBiquadFilter();
    rcsBand.type = "bandpass";
    rcsBand.frequency.value = 2650;
    rcsBand.Q.value = 2.6;
    const rcsGain = ctx.createGain();
    rcsGain.gain.value = 0.0;
    rcsSrc.connect(rcsBand);
    rcsBand.connect(rcsGain);
    rcsGain.connect(compressor);
    rcsSrc.start();

    this.ctx = ctx;
    this.masterGain = masterGain;
    this.merlinFilter = merlinFilter;
    this.merlinGain = merlinGain;
    this.subOsc = subOsc;
    this.subGain = subGain;
    this.aeroFilter = aeroFilter;
    this.aeroGain = aeroGain;
    this.rcsGain = rcsGain;
    this.initialized = true;
    return true;
  }

  public setEnabled(next: boolean): void {
    this.enabled = next;
    if (next) {
      if (!this.ensureContext() || !this.ctx || !this.masterGain) return;
      if (this.ctx.state === "suspended") {
        void this.ctx.resume();
      }
      this.masterGain.gain.setTargetAtTime(0.68, this.ctx.currentTime, 0.05);
    } else {
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
      if (this.ctx && this.masterGain) {
        this.masterGain.gain.setTargetAtTime(0.0, this.ctx.currentTime, 0.03);
        const ctxRef = this.ctx;
        window.setTimeout(() => {
          if (!this.enabled && ctxRef.state === "running") {
            void ctxRef.suspend();
          }
        }, 120);
      }
    }
  }

  public update(input: AudioTelemetryInput): void {
    const isSeekOrReset =
      input.runId !== this.lastRunId ||
      input.simTimeS < this.lastSimTimeS - 0.25 ||
      input.simTimeS > this.lastSimTimeS + 2.5;

    if (isSeekOrReset) {
      this.lastRunId = input.runId;
      this.lastSimTimeS = input.simTimeS;
      this.lastMach = input.mach;
      this.lastLegsLocked = input.legsLocked;
      this.lastCalloutKey = input.reentryPhase;
    }

    if (!this.enabled || !this.ctx || !this.merlinGain || !this.merlinFilter || !this.subGain || !this.subOsc || !this.aeroGain || !this.aeroFilter || !this.rcsGain) {
      this.lastSimTimeS = input.simTimeS;
      this.lastMach = input.mach;
      this.lastLegsLocked = input.legsLocked;
      return;
    }

    const now = this.ctx.currentTime;
    const wallMs = performance.now();

    if (!input.isPlaying) {
      this.merlinGain.gain.setTargetAtTime(0.0, now, 0.06);
      this.subGain.gain.setTargetAtTime(0.0, now, 0.06);
      this.aeroGain.gain.setTargetAtTime(0.0, now, 0.06);
      this.rcsGain.gain.setTargetAtTime(0.0, now, 0.04);
      this.lastSimTimeS = input.simTimeS;
      this.lastMach = input.mach;
      this.lastLegsLocked = input.legsLocked;
      return;
    }

    // 1. Atmospheric acoustic propagation factor:
    // Full roar at sea level -> muffled low-pass in stratosphere -> absolute silence in vacuum (>75 km)
    const altM = Math.max(0, input.altitudeM);
    const airAcoustic = altM >= 75_000 ? 0.0 : Math.exp(-altM / 15_500);
    const engineScale =
      input.activeEngines >= 7
        ? 1.0
        : input.activeEngines >= 3
          ? 0.68
          : input.activeEngines >= 1
            ? 0.44
            : 0.0;
    const thr = Math.max(0, Math.min(1, input.throttle));

    // Subtle hull-conducted low rumble for vacuum MVac burn so space stays hushed yet tangible
    const vacMvacRumble = input.mvacThrottle > 0.05 ? 0.055 * input.mvacThrottle : 0.0;
    const targetMerlinVol = thr * engineScale * airAcoustic * 0.62 + vacMvacRumble;
    const cutoffHz =
      airAcoustic > 0.01
        ? 135 + airAcoustic * (900 + 850 * engineScale * thr)
        : 95;
    this.merlinFilter.frequency.setTargetAtTime(cutoffHz, now, 0.08);
    this.merlinGain.gain.setTargetAtTime(targetMerlinVol, now, 0.06);

    const subFreq = 36 + engineScale * 14 + thr * 12;
    this.subOsc.frequency.setTargetAtTime(subFreq, now, 0.08);
    this.subGain.gain.setTargetAtTime(
      thr * engineScale * airAcoustic * 0.38 + vacMvacRumble * 0.7,
      now,
      0.06
    );

    // 2. Aerodynamic airflow rush driven by dynamic pressure q (Max-Q & atmospheric reentry)
    const qNorm = Math.min(1, Math.max(0, input.dynamicPressureKpa / 38.0));
    this.aeroFilter.frequency.setTargetAtTime(280 + qNorm * 920, now, 0.08);
    this.aeroGain.gain.setTargetAtTime(qNorm * airAcoustic * 0.24, now, 0.08);

    // 3. Cold-gas N2 RCS jets (audible via spacecraft hull vibration even in exoatmospheric space!)
    const rcsVol = Math.min(1, Math.max(0, input.rcsLevel)) * 0.22;
    this.rcsGain.gain.setTargetAtTime(rcsVol, now, 0.025);

    // 4. Twin Falcon 9 Sonic Boom when decelerating downward through Mach 1.0 below 20 km
    if (
      !isSeekOrReset &&
      this.lastMach >= 1.02 &&
      input.mach < 0.99 &&
      input.vzMps < -20 &&
      altM < 20_000 &&
      wallMs - this.lastBoomWallMs > 4500
    ) {
      this.lastBoomWallMs = wallMs;
      this.triggerDoubleSonicBoom();
    }

    // 5. Landing leg lock mechanical confirmation chime
    if (!isSeekOrReset && !this.lastLegsLocked && input.legsLocked) {
      this.triggerLegLockChime();
    }

    this.lastSimTimeS = input.simTimeS;
    this.lastMach = input.mach;
    this.lastLegsLocked = input.legsLocked;
  }

  public triggerPhaseCallout(phaseKey: string, spokenText?: string): void {
    if (!this.enabled || !this.ctx || !this.masterGain) return;
    if (phaseKey === this.lastCalloutKey) return;
    const wallMs = performance.now();
    if (wallMs - this.lastCalloutWallMs < 1400) return;

    this.lastCalloutKey = phaseKey;
    this.lastCalloutWallMs = wallMs;

    // Clean SpaceX-style dual-tone mission control telemetry chime
    const now = this.ctx.currentTime;
    const playPip = (freq: number, offsetS: number, durS: number) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + offsetS);
      g.gain.setValueAtTime(0.0001, now + offsetS);
      g.gain.exponentialRampToValueAtTime(0.11, now + offsetS + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, now + offsetS + durS);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(now + offsetS);
      osc.stop(now + offsetS + durS + 0.02);
    };
    playPip(660, 0.0, 0.11);
    playPip(990, 0.09, 0.14);

    if (spokenText && typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(spokenText);
      utter.lang = "en-US";
      utter.rate = 1.12;
      utter.pitch = 0.96;
      utter.volume = 0.65;
      window.speechSynthesis.speak(utter);
    }
  }

  private triggerDoubleSonicBoom(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    // Iconic Falcon 9 twin shockwave ("BOOM-BOOM" separated by 115 ms: interstage + octaweb)
    for (const delayS of [0.0, 0.115]) {
      const t0 = now + delayS;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(105, t0);
      osc.frequency.exponentialRampToValueAtTime(26, t0 + 0.24);
      g.gain.setValueAtTime(0.001, t0);
      g.gain.linearRampToValueAtTime(0.85, t0 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.34);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t0);
      osc.stop(t0 + 0.38);

      // Sharp atmospheric N-wave pressure crack
      const len = Math.floor(this.ctx.sampleRate * 0.22);
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (this.ctx.sampleRate * 0.045));
      }
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      const flt = this.ctx.createBiquadFilter();
      flt.type = "lowpass";
      flt.frequency.setValueAtTime(520, t0);
      flt.frequency.exponentialRampToValueAtTime(85, t0 + 0.2);
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.75, t0);
      ng.gain.exponentialRampToValueAtTime(0.001, t0 + 0.22);
      src.connect(flt);
      flt.connect(ng);
      ng.connect(this.masterGain);
      src.start(t0);
    }
  }

  private triggerLegLockChime(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const freqs = [880, 1175, 1320];
    freqs.forEach((f, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const t0 = now + idx * 0.065;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(f, t0);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(0.14, t0 + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.14);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t0);
      osc.stop(t0 + 0.16);
    });
  }

  public dispose(): void {
    this.enabled = false;
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
    this.initialized = false;
  }
}
