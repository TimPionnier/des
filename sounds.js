// Sons de dés synthétisés (Web Audio), déclenchés par les chocs du moteur physique.
// kind : 'floor' (le fond du plateau), 'wall' (le bord en bois), 'die' (un autre dé)

const jitter = (f, p = 0.08) => f * (1 + (Math.random() * 2 - 1) * p);

// E — vrai enregistrement : « Dice (6) pour on felt » par 2BACH (Freesound n° 185982, licence CC0).
// Chaque choc a été découpé dans l'enregistrement : [début (s), durée (s), brillant (1 = choc dé contre dé)]
const GRAINS = [[0.0, 0.032, 1], [0.052, 0.044, 1], [0.116, 0.034, 1], [0.17, 0.034, 1], [0.224, 0.034, 0], [0.278, 0.064, 0], [0.362, 0.084, 1], [0.466, 0.044, 1], [0.53, 0.03, 0], [0.58, 0.03, 0], [0.63, 0.052, 1], [0.702, 0.05, 0], [0.772, 0.052, 1], [0.844, 0.04, 1], [0.904, 0.04, 0], [0.964, 0.044, 1], [1.028, 0.06, 0], [1.108, 0.06, 0], [1.188, 0.032, 1], [1.24, 0.038, 0], [1.298, 0.032, 1], [1.35, 0.046, 1], [1.416, 0.048, 0], [1.484, 0.048, 1], [1.552, 0.05, 0], [1.622, 0.04, 0], [1.682, 0.074, 0], [1.776, 0.036, 0], [1.832, 0.03, 0], [1.882, 0.032, 1], [1.934, 0.066, 1], [2.02, 0.034, 0], [2.074, 0.048, 0], [2.142, 0.03, 1], [2.192, 0.038, 1], [2.25, 0.046, 0], [2.316, 0.03, 1], [2.366, 0.042, 0], [2.428, 0.048, 0], [2.496, 0.048, 0], [2.564, 0.034, 1], [2.618, 0.04, 1], [2.678, 0.03, 1], [2.728, 0.03, 0], [2.778, 0.038, 0], [2.836, 0.032, 1], [2.888, 0.056, 0], [2.964, 0.058, 1]];
const SAMPLE_URL = new URL('./sons/impacts-feutre.wav', import.meta.url).href;

export const PRESETS = {
  E: { label: 'Enregistrement sur feutre', sample: true },
  // A — l'ancien son : un simple bruit filtré, identique pour tous les chocs
  A: { label: 'Actuel (référence)', legacy: true },
  // B — dé en plastique sur feutre épais : sourd, avec de petits clics entre dés
  B: {
    label: 'Feutre (sourd)',
    floor: { noise: { type: 'lowpass', f: 650, q: 0.7, dur: 0.07, g: 0.9 }, modes: [[2600, 0.010, 0.10], [4300, 0.008, 0.06]] },
    wall:  { noise: { type: 'lowpass', f: 1400, q: 0.7, dur: 0.04, g: 0.5 }, modes: [[430, 0.07, 0.35], [990, 0.045, 0.2], [1700, 0.03, 0.12], [3600, 0.015, 0.12]] },
    die:   { noise: { type: 'bandpass', f: 5200, q: 1.2, dur: 0.008, g: 0.35 }, modes: [[3100, 0.035, 0.35], [4950, 0.025, 0.25], [7300, 0.015, 0.15]] },
    roll:  { type: 'lowpass', f: 420, q: 0.5, g: 0.22 },
  },
  // C — plateau en bois nu : claquements plus nets, résonance du bois
  C: {
    label: 'Bois (claquant)',
    floor: { noise: { type: 'bandpass', f: 2400, q: 0.9, dur: 0.02, g: 0.5 }, modes: [[520, 0.06, 0.35], [1180, 0.04, 0.25], [3300, 0.02, 0.2], [5200, 0.012, 0.12]] },
    wall:  { noise: { type: 'bandpass', f: 1800, q: 0.9, dur: 0.02, g: 0.5 }, modes: [[380, 0.09, 0.45], [870, 0.06, 0.3], [1550, 0.04, 0.18], [3600, 0.015, 0.12]] },
    die:   { noise: { type: 'bandpass', f: 5600, q: 1.2, dur: 0.008, g: 0.4 }, modes: [[3300, 0.04, 0.4], [5200, 0.028, 0.28], [7700, 0.016, 0.16]] },
    roll:  { type: 'bandpass', f: 1500, q: 0.6, g: 0.16 },
  },
  // D — dés lourds en résine sur feutre fin : mélange des deux, plus grave
  D: {
    label: 'Feutre fin (dés lourds)',
    floor: { noise: { type: 'lowpass', f: 1100, q: 0.8, dur: 0.05, g: 0.7 }, modes: [[340, 0.05, 0.3], [2100, 0.02, 0.18], [3500, 0.012, 0.1]] },
    wall:  { noise: { type: 'lowpass', f: 1600, q: 0.7, dur: 0.035, g: 0.5 }, modes: [[400, 0.08, 0.4], [920, 0.05, 0.25], [2900, 0.02, 0.14]] },
    die:   { noise: { type: 'bandpass', f: 4200, q: 1.2, dur: 0.01, g: 0.35 }, modes: [[2500, 0.04, 0.38], [4000, 0.03, 0.26], [6100, 0.018, 0.14]] },
    roll:  { type: 'lowpass', f: 650, q: 0.5, g: 0.2 },
  },
};

export class DiceSound {
  constructor(preset = 'E') {
    this.preset = preset;
    this.last = {};
    this.lastGrain = -1;
    this.vol = 80;
    this.sampleData = fetch(SAMPLE_URL).then((r) => r.arrayBuffer()).catch(() => null);
    // prépare l'audio dès le premier geste, pour que le premier lancer ait déjà du son
    const unlock = () => { const c = this.init(); if (c.state === 'suspended') c.resume(); };
    for (const ev of ['pointerdown', 'keydown']) window.addEventListener(ev, unlock, { once: true, capture: true });
  }

  // volume de 0 à 100 (80 = niveau d'origine), courbe quadratique pour suivre l'oreille
  gainFor(v) { return Math.pow(v / 80, 2); }
  setVolume(v) {
    this.vol = v;
    if (this.volumeNode) this.volumeNode.gain.setTargetAtTime(this.gainFor(v), this.ctx.currentTime, 0.03);
  }

  // joue un choc enregistré au hasard (pas deux fois le même d'affilée)
  playGrain(kind, amp, t) {
    const pool = GRAINS.map((g, i) => [g, i]).filter(([g, i]) => (kind === 'die' ? g[2] : !g[2]) && i !== this.lastGrain);
    const [[start, dur], i] = pool[Math.floor(Math.random() * pool.length)];
    this.lastGrain = i;
    const src = this.ctx.createBufferSource();
    src.buffer = this.sample;
    src.playbackRate.value = jitter(kind === 'wall' ? 0.92 : 1, 0.05);
    const gn = this.ctx.createGain();
    gn.gain.value = amp * (kind === 'die' ? 0.75 : 1);
    src.connect(gn).connect(this.master);
    src.start(t, start, dur);
  }

  setPreset(p) {
    this.preset = p;
    if (this.rollChain) { this.rollChain.stop(); this.rollChain = null; }
  }

  init() {
    if (this.ctx) return this.ctx;
    const ctx = (this.ctx = new AudioContext());
    this.master = ctx.createDynamicsCompressor();
    this.master.threshold.value = -12;
    this.volumeNode = ctx.createGain();
    this.volumeNode.gain.value = this.gainFor(this.vol);
    this.master.connect(this.volumeNode).connect(ctx.destination);
    const len = ctx.sampleRate * 2;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const ch = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) ch[i] = Math.random() * 2 - 1;
    this.sampleData.then((buf) => buf && ctx.decodeAudioData(buf)).then((b) => { this.sample = b; }).catch(() => {});
    return ctx;
  }

  burst({ type, f, q, dur, g }, amp, t) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const flt = ctx.createBiquadFilter();
    flt.type = type; flt.frequency.value = jitter(f, 0.15); flt.Q.value = q;
    const gn = ctx.createGain();
    gn.gain.setValueAtTime(g * amp, t);
    gn.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(flt).connect(gn).connect(this.master);
    src.start(t, Math.random() * 1.5, dur + 0.01);
  }

  modes(list, amp, t) {
    const ctx = this.ctx;
    for (const [f, decay, g] of list) {
      const o = ctx.createOscillator();
      o.frequency.value = jitter(f);
      const gn = ctx.createGain();
      gn.gain.setValueAtTime(0, t);
      gn.gain.linearRampToValueAtTime(g * amp, t + 0.0015);
      gn.gain.exponentialRampToValueAtTime(0.0001, t + decay * 4);
      o.connect(gn).connect(this.master);
      o.start(t); o.stop(t + decay * 4 + 0.01);
    }
  }

  impact(kind, v) {
    if (v < 0.8) return;
    const ctx = this.init();
    if (ctx.state === 'suspended') ctx.resume();
    const now = performance.now();
    if (now - (this.last[kind] || 0) < 12) return;
    this.last[kind] = now;
    const amp = Math.pow(Math.min(1, v / 14), 1.2);
    const t = ctx.currentTime + 0.005;
    const P = PRESETS[this.preset];
    if (P.sample) {
      if (this.sample) return this.playGrain(kind, Math.pow(Math.min(1, v / 12), 1.1), t);
      return; // enregistrement pas encore chargé
    }
    if (P.legacy) return this.burst({ type: 'bandpass', f: 2500, q: 3, dur: 0.05, g: 0.9 }, Math.min(1, v / 14), t);
    const s = P[kind];
    this.burst(s.noise, amp, t);
    this.modes(s.modes, amp, t);
  }

  // frottement continu des dés qui roulent sur le fond (level ~ vitesse cumulée)
  rolling(level) {
    const P = PRESETS[this.preset];
    if (!this.ctx || P.legacy || P.sample) return;
    if (!this.rollChain) {
      const ctx = this.ctx;
      const src = ctx.createBufferSource();
      src.buffer = this.noise; src.loop = true;
      const flt = ctx.createBiquadFilter();
      flt.type = P.roll.type; flt.frequency.value = P.roll.f; flt.Q.value = P.roll.q;
      this.rollGain = ctx.createGain();
      this.rollGain.gain.value = 0;
      src.connect(flt).connect(this.rollGain).connect(this.master);
      src.start();
      this.rollChain = src;
    }
    const target = Math.min(1, level / 25) * P.roll.g;
    this.rollGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.04);
  }
}
