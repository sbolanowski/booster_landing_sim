/**
 * Zero-asset procedural WebAudio synthesizer for Falcon 9 aerospace acoustics:
 * - 9-Merlin sub-bass roar & crackle dynamically low-pass filtered by atmospheric density
 *   (attenuating smoothly to absolute vacuum silence above ~75 km)
 * - Authentic twin Falcon 9 sonic boom ("BOOM-BOOM", ~115 ms apart) when decelerating through Mach 1
 * - Crisp band-pass cold-gas N2 RCS thruster hiss
 * - Aerospace landing-leg lock chime & major mission phase callout tones/voice
 */

export type CalloutId =
  | "liftoff"
  | "stage_sep"
  | "mvac_ign"
  | "fairing_sep"
  | "boostback"
  | "entry_burn"
  | "seco_orbit"
  | "sat_deploy"
  | "solar_deploy"
  | "landing_burn"
  | "touchdown";

const ALL_CALLOUT_IDS: readonly CalloutId[] = [
  "liftoff",
  "stage_sep",
  "mvac_ign",
  "fairing_sep",
  "boostback",
  "entry_burn",
  "seco_orbit",
  "sat_deploy",
  "solar_deploy",
  "landing_burn",
  "touchdown",
];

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
  private voiceBus: GainNode | null = null;
  private activeVoiceSrc: AudioBufferSourceNode | null = null;
  private activeVoiceGain: GainNode | null = null;
  private calloutBuffers = new Map<CalloutId, AudioBuffer>();
  private calloutsPreloaded = false;

  private enabled = false;
  private initialized = false;
  private lastRunId = "";
  private lastSimTimeS = -1;
  private lastMach = 0;
  private lastLegsLocked = false;
  private lastCalloutKey = "";
  private lastBoomWallMs = 0;
  private lastCalloutWallMs = 0;
  private lastImpactWallMs = 0;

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

    // 1. Procedural 3-second brown/pink-weighted rocket exhaust noise buffer with
    //    seamless 250 ms cosine boundary crossfade (guarantees zero loop-seam clicks)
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
    const xfadeSamples = Math.min(Math.floor(sr * 0.25), Math.floor(len / 4));
    for (let i = 0; i < xfadeSamples; i++) {
      const w = 0.5 - 0.5 * Math.cos((Math.PI * i) / xfadeSamples);
      const tailIdx = len - xfadeSamples + i;
      rocketData[i] = rocketData[i] * w + rocketData[tailIdx] * (1 - w);
      rocketData[tailIdx] = rocketData[tailIdx] * (1 - w) + rocketData[i] * w;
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
    const wFade = Math.min(Math.floor(sr * 0.05), Math.floor(whiteData.length / 4));
    for (let i = 0; i < wFade; i++) {
      const w = 0.5 - 0.5 * Math.cos((Math.PI * i) / wFade);
      const tailIdx = whiteData.length - wFade + i;
      whiteData[i] = whiteData[i] * w + whiteData[tailIdx] * (1 - w);
      whiteData[tailIdx] = whiteData[tailIdx] * (1 - w) + whiteData[i] * w;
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

    // 3. SpaceX Mission Control VHF Radio Voice Bus (320-3400 Hz band-limited, click-free)
    const voiceHp = ctx.createBiquadFilter();
    voiceHp.type = "highpass";
    voiceHp.frequency.value = 320;
    const voiceLp = ctx.createBiquadFilter();
    voiceLp.type = "lowpass";
    voiceLp.frequency.value = 3400;
    const voicePresence = ctx.createBiquadFilter();
    voicePresence.type = "peaking";
    voicePresence.frequency.value = 1550;
    voicePresence.Q.value = 1.1;
    voicePresence.gain.value = 3.0;
    const voiceBus = ctx.createGain();
    voiceBus.gain.value = 0.85;
    voiceBus.connect(voiceHp);
    voiceHp.connect(voiceLp);
    voiceLp.connect(voicePresence);
    voicePresence.connect(masterGain);

    this.ctx = ctx;
    this.masterGain = masterGain;
    this.merlinFilter = merlinFilter;
    this.merlinGain = merlinGain;
    this.subOsc = subOsc;
    this.subGain = subGain;
    this.aeroFilter = aeroFilter;
    this.aeroGain = aeroGain;
    this.rcsGain = rcsGain;
    this.voiceBus = voiceBus;
    this.initialized = true;
    return true;
  }

  private async loadCalloutBuffer(id: CalloutId): Promise<AudioBuffer | null> {
    const cached = this.calloutBuffers.get(id);
    if (cached) return cached;
    if (!this.ctx || typeof fetch === "undefined") return null;
    try {
      const res = await fetch(`/audio/callouts/${id}.m4a`);
      if (!res.ok) return null;
      const arr = await res.arrayBuffer();
      const decoded = await this.ctx.decodeAudioData(arr);
      this.calloutBuffers.set(id, decoded);
      return decoded;
    } catch {
      return null;
    }
  }

  private preloadCallouts(): void {
    if (this.calloutsPreloaded || !this.ctx) return;
    this.calloutsPreloaded = true;
    for (const id of ALL_CALLOUT_IDS) {
      void this.loadCalloutBuffer(id);
    }
  }

  private stopActiveVoiceSmoothly(): void {
    if (!this.ctx || !this.activeVoiceSrc || !this.activeVoiceGain) return;
    const now = this.ctx.currentTime;
    const prevSrc = this.activeVoiceSrc;
    const prevGain = this.activeVoiceGain;
    this.activeVoiceSrc = null;
    this.activeVoiceGain = null;
    try {
      prevGain.gain.cancelScheduledValues(now);
      prevGain.gain.setValueAtTime(prevGain.gain.value, now);
      prevGain.gain.linearRampToValueAtTime(0.0, now + 0.025);
      prevSrc.stop(now + 0.035);
    } catch {
      // Source may have already finished naturally
    }
  }

  public setEnabled(next: boolean): void {
    this.enabled = next;
    if (next) {
      if (!this.ensureContext() || !this.ctx || !this.masterGain) return;
      if (this.ctx.state === "suspended") {
        void this.ctx.resume();
      }
      this.masterGain.gain.setTargetAtTime(0.68, this.ctx.currentTime, 0.05);
      this.preloadCallouts();
    } else {
      this.stopActiveVoiceSmoothly();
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

  private playZeroClickTone(
    freqHz: number,
    offsetS: number,
    durS: number,
    peakGain: number,
    type: OscillatorType = "sine"
  ): void {
    if (!this.ctx || !this.masterGain) return;
    const t0 = this.ctx.currentTime + offsetS;
    const attack = Math.min(0.018, durS * 0.25);
    const release = Math.min(0.032, durS * 0.45);
    const tEnd = t0 + durS;

    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqHz, t0);
    // Strict linear 0 -> peak -> 0 envelope with 30 ms zero-amplitude tail before stop (zero DC pop)
    g.gain.setValueAtTime(0.0, t0);
    g.gain.linearRampToValueAtTime(peakGain, t0 + attack);
    g.gain.setValueAtTime(peakGain, Math.max(t0 + attack, tEnd - release));
    g.gain.linearRampToValueAtTime(0.0, tEnd);

    osc.connect(g);
    g.connect(this.masterGain);
    osc.onended = () => {
      osc.disconnect();
      g.disconnect();
    };
    osc.start(t0);
    osc.stop(tEnd + 0.03);
  }

  private playVoiceBuffer(buf: AudioBuffer, delayS: number): void {
    if (!this.enabled || !this.ctx || !this.voiceBus) return;
    this.stopActiveVoiceSmoothly();

    const t0 = this.ctx.currentTime + delayS;
    const dur = buf.duration;
    const tEnd = t0 + dur;

    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0, t0);
    g.gain.linearRampToValueAtTime(1.0, t0 + Math.min(0.02, dur * 0.15));
    g.gain.setValueAtTime(1.0, Math.max(t0 + 0.02, tEnd - 0.06));
    g.gain.linearRampToValueAtTime(0.0, tEnd);

    src.connect(g);
    g.connect(this.voiceBus);
    src.onended = () => {
      src.disconnect();
      g.disconnect();
      if (this.activeVoiceSrc === src) {
        this.activeVoiceSrc = null;
        this.activeVoiceGain = null;
      }
    };
    this.activeVoiceSrc = src;
    this.activeVoiceGain = g;
    src.start(t0);
  }

  public triggerPhaseCallout(
    phaseKey: string,
    kind: "milestone" | "orbit" | "touchdown" = "milestone",
    calloutId?: CalloutId
  ): void {
    if (!this.enabled || !this.ctx || !this.masterGain) return;
    if (phaseKey === this.lastCalloutKey) return;
    const wallMs = performance.now();
    if (wallMs - this.lastCalloutWallMs < 1400) return;

    this.lastCalloutKey = phaseKey;
    this.lastCalloutWallMs = wallMs;

    // 1. Crisp zero-click Quindar mission-control intro tone
    if (kind === "touchdown") {
      this.playZeroClickTone(660, 0.0, 0.09, 0.09, "sine");
      this.playZeroClickTone(880, 0.08, 0.09, 0.09, "sine");
      this.playZeroClickTone(1320, 0.16, 0.14, 0.10, "sine");
    } else if (kind === "orbit") {
      this.playZeroClickTone(1262, 0.0, 0.08, 0.065, "sine");
      this.playZeroClickTone(1588, 0.085, 0.095, 0.07, "sine");
    } else {
      this.playZeroClickTone(784, 0.0, 0.08, 0.075, "sine");
      this.playZeroClickTone(1046, 0.075, 0.095, 0.08, "sine");
    }

    // 2. Click-free WebAudio Mission Control VHF radio voice clip (no macOS speechSynthesis pop!)
    if (calloutId) {
      const cached = this.calloutBuffers.get(calloutId);
      if (cached) {
        this.playVoiceBuffer(cached, 0.18);
      } else {
        void this.loadCalloutBuffer(calloutId).then((buf) => {
          if (buf && this.enabled && this.lastCalloutKey === phaseKey) {
            this.playVoiceBuffer(buf, 0.04);
          }
        });
      }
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
      g.gain.setValueAtTime(0.0, t0);
      g.gain.linearRampToValueAtTime(0.82, t0 + 0.014);
      g.gain.linearRampToValueAtTime(0.0, t0 + 0.34);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.onended = () => {
        osc.disconnect();
        g.disconnect();
      };
      osc.start(t0);
      osc.stop(t0 + 0.38);

      // Sharp atmospheric N-wave pressure crack with smooth zero tail
      const len = Math.floor(this.ctx.sampleRate * 0.22);
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        const env = Math.exp(-i / (this.ctx.sampleRate * 0.045));
        const tailFade = i > len - 400 ? (len - i) / 400 : 1.0;
        data[i] = (Math.random() * 2 - 1) * env * tailFade;
      }
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      const flt = this.ctx.createBiquadFilter();
      flt.type = "lowpass";
      flt.frequency.setValueAtTime(520, t0);
      flt.frequency.exponentialRampToValueAtTime(85, t0 + 0.2);
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.0, t0);
      ng.gain.linearRampToValueAtTime(0.72, t0 + 0.008);
      ng.gain.linearRampToValueAtTime(0.0, t0 + 0.22);
      src.connect(flt);
      flt.connect(ng);
      ng.connect(this.masterGain);
      src.onended = () => {
        src.disconnect();
        flt.disconnect();
        ng.disconnect();
      };
      src.start(t0);
    }
  }

  private triggerLegLockChime(): void {
    this.playZeroClickTone(880, 0.0, 0.09, 0.095, "triangle");
    this.playZeroClickTone(1175, 0.065, 0.09, 0.095, "triangle");
    this.playZeroClickTone(1320, 0.13, 0.13, 0.105, "triangle");
  }

  /**
   * Synthesize a dramatic click-free RP-1/LOX crash detonation boom, plus a towering
   * roaring Atlantic ocean splash & water cascade when `isWater === true`.
   */
  public triggerImpactExplosion(isWater: boolean): void {
    if (!this.enabled || !this.ctx || !this.masterGain) return;
    const wallMs = performance.now();
    if (wallMs - this.lastImpactWallMs < 2500) return;
    this.lastImpactWallMs = wallMs;

    const now = this.ctx.currentTime;
    const sr = this.ctx.sampleRate;

    // 1. Sub-bass RP-1/LOX shockwave detonation punch (92 Hz -> 18 Hz)
    const subOsc = this.ctx.createOscillator();
    const subG = this.ctx.createGain();
    subOsc.type = "sine";
    subOsc.frequency.setValueAtTime(92, now);
    subOsc.frequency.exponentialRampToValueAtTime(18, now + 0.65);
    subG.gain.setValueAtTime(0.0, now);
    subG.gain.linearRampToValueAtTime(0.95, now + 0.012);
    subG.gain.linearRampToValueAtTime(0.0, now + 1.15);
    subOsc.connect(subG);
    subG.connect(this.masterGain);
    subOsc.onended = () => {
      subOsc.disconnect();
      subG.disconnect();
    };
    subOsc.start(now);
    subOsc.stop(now + 1.2);

    // 2. Broadband low-passed fireball roar & debris crackle (2.6 s decay, smooth zero tail)
    const expDur = 2.6;
    const expLen = Math.floor(sr * expDur);
    const expBuf = this.ctx.createBuffer(1, expLen, sr);
    const expData = expBuf.getChannelData(0);
    let lp = 0;
    for (let i = 0; i < expLen; i++) {
      const t = i / sr;
      const white = Math.random() * 2 - 1;
      lp = 0.92 * lp + 0.08 * white;
      const crackle = t < 0.8 && Math.random() > 0.992 ? (Math.random() * 2 - 1) * 0.9 : 0;
      const env = Math.exp(-t / 0.72);
      const tailFade = i > expLen - 1200 ? (expLen - i) / 1200 : 1.0;
      expData[i] = Math.max(-1, Math.min(1, (lp * 2.4 + white * 0.35 + crackle) * env * tailFade));
    }
    const expSrc = this.ctx.createBufferSource();
    expSrc.buffer = expBuf;
    const expFlt = this.ctx.createBiquadFilter();
    expFlt.type = "lowpass";
    expFlt.frequency.setValueAtTime(1250, now);
    expFlt.frequency.exponentialRampToValueAtTime(110, now + 2.2);
    const expG = this.ctx.createGain();
    expG.gain.setValueAtTime(0.0, now);
    expG.gain.linearRampToValueAtTime(0.92, now + 0.015);
    expG.gain.linearRampToValueAtTime(0.0, now + expDur);
    expSrc.connect(expFlt);
    expFlt.connect(expG);
    expG.connect(this.masterGain);
    expSrc.onended = () => {
      expSrc.disconnect();
      expFlt.disconnect();
      expG.disconnect();
    };
    expSrc.start(now);

    // 3. Ocean-only towering Atlantic water splash & falling spray cascade
    if (isWater) {
      const spDur = 2.8;
      const spLen = Math.floor(sr * spDur);
      const spBuf = this.ctx.createBuffer(1, spLen, sr);
      const spData = spBuf.getChannelData(0);
      for (let i = 0; i < spLen; i++) {
        const t = i / sr;
        // Double-peaked water envelope: initial geyser eruption (0.15s) + falling spray wash (1.1s)
        const surge1 = Math.exp(-Math.pow((t - 0.16) / 0.22, 2)) * 1.0;
        const surge2 = Math.exp(-Math.pow((t - 1.05) / 0.68, 2)) * 0.62;
        const tailFade = i > spLen - 1600 ? (spLen - i) / 1600 : 1.0;
        spData[i] = (Math.random() * 2 - 1) * (surge1 + surge2) * tailFade;
      }
      const spSrc = this.ctx.createBufferSource();
      spSrc.buffer = spBuf;
      const spBand = this.ctx.createBiquadFilter();
      spBand.type = "bandpass";
      spBand.frequency.setValueAtTime(1650, now + 0.04);
      spBand.frequency.exponentialRampToValueAtTime(620, now + 2.4);
      spBand.Q.value = 0.65;
      const spG = this.ctx.createGain();
      spG.gain.setValueAtTime(0.0, now + 0.04);
      spG.gain.linearRampToValueAtTime(0.72, now + 0.14);
      spG.gain.linearRampToValueAtTime(0.0, now + spDur);
      spSrc.connect(spBand);
      spBand.connect(spG);
      spG.connect(this.masterGain);
      spSrc.onended = () => {
        spSrc.disconnect();
        spBand.disconnect();
        spG.disconnect();
      };
      spSrc.start(now + 0.04);
    }
  }

  public dispose(): void {
    this.enabled = false;
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
    this.initialized = false;
  }
}
