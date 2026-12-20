// Synthesised engine, crash, horn and countdown sounds; player 1 on the left speaker, player 2 on the right.
const PAN = [-0.7, 0.7, -0.7, 0.7];
const AIR = { notes: [185, 233], air: true };
const HORNS = {
  hatch: { notes: [460, 580] }, sedan: { notes: [405, 510] }, sports: { notes: [520, 655] },
  ute: { notes: [350, 440] }, van: { notes: [330, 415] }, police: { notes: [420, 530] },
  bus: AIR, bline: AIR, firetruck: { notes: [165, 208], air: true }, bintruck: { notes: [175, 220], air: true },
};

export class Sound {
  constructor() {
    this.ctx = new AudioContext();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.5;
    this.master.connect(this.ctx.destination);
    this.pans = PAN.map(p => {
      const n = this.ctx.createStereoPanner();
      n.pan.value = p;
      n.connect(this.master);
      return n;
    });
    this.engines = this.pans.map(pan => this.engine(pan));
    this.players = 0;
    const resume = () => this.ctx.resume();
    addEventListener('keydown', resume);
    addEventListener('pointerdown', resume);
  }

  // Tyre squeal: a wavering high tone plus filtered noise, its level following how hard each car slides.
  skid(i, level) {
    if (!this.skids) {
      const c = this.ctx, buf = c.createBuffer(1, c.sampleRate, c.sampleRate), d = buf.getChannelData(0);
      for (let k = 0; k < d.length; k++) d[k] = Math.random() * 2 - 1;
      this.skids = this.pans.map((pan, n) => {
        const out = c.createGain();
        out.gain.value = 0;
        out.connect(pan);
        const noise = c.createBufferSource(), bp = c.createBiquadFilter(), ng = c.createGain();
        noise.buffer = buf;
        noise.loop = true;
        bp.type = 'bandpass';
        bp.frequency.value = 2200;
        bp.Q.value = 4;
        ng.gain.value = 0.5;
        noise.connect(bp).connect(ng).connect(out);
        noise.start();
        const tone = c.createOscillator(), tf = c.createBiquadFilter(), tg = c.createGain();
        tone.type = 'sawtooth';
        tone.frequency.value = 1150 + n * 70;
        tf.type = 'bandpass';
        tf.frequency.value = 1300;
        tf.Q.value = 6;
        tg.gain.value = 0.6;
        const wob = c.createOscillator(), wg = c.createGain();
        wob.frequency.value = 9;
        wg.gain.value = 60;
        wob.connect(wg).connect(tone.frequency);
        tone.connect(tf).connect(tg).connect(out);
        tone.start();
        wob.start();
        return { out, tone };
      });
    }
    const sk = this.skids[i], t = this.ctx.currentTime;
    sk.out.gain.setTargetAtTime(level * 0.3, t, 0.04);
    sk.tone.frequency.setTargetAtTime(1000 + level * 400 + i * 70, t, 0.1);
  }

  // Australian-style electronic siren: a slow wail, or the fast yelp when a chase is close.
  siren(i, level, yelp = false) {
    const c = this.ctx;
    if (!this.sirens) {
      this.sirens = this.pans.map(pan => {
        const osc = c.createOscillator(), f = c.createBiquadFilter(), g = c.createGain();
        osc.type = 'square';
        osc.frequency.value = 700;
        f.type = 'lowpass';
        f.frequency.value = 2600;
        g.gain.value = 0;
        osc.connect(f).connect(g).connect(pan);
        osc.start();
        return { osc, g };
      });
    }
    const s = this.sirens[i], t = c.currentTime;
    const sweep = yelp ? (t / 0.34) % 1 : 0.5 - 0.5 * Math.cos(2 * Math.PI * t / 4.2);
    s.osc.frequency.setTargetAtTime(650 + 850 * sweep, t, yelp ? 0.01 : 0.03);
    s.g.gain.setTargetAtTime(level * 0.09, t, 0.1);
  }

  // One player hears everything from the middle; otherwise left and right columns of the screen.
  setPlayers(n) {
    if (n === this.players) return;
    this.players = n;
    this.pans.forEach((p, i) => { p.pan.value = n === 1 ? 0 : PAN[i]; });
  }

  get blocked() {
    return this.ctx.state !== 'running';
  }

  engine(out) {
    const c = this.ctx, gain = c.createGain(), filter = c.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 600;
    gain.gain.value = 0;
    const a = c.createOscillator(), b = c.createOscillator();
    a.type = 'sawtooth';
    b.type = 'square';
    a.connect(filter);
    b.connect(filter);
    filter.connect(gain);
    gain.connect(out);
    a.start();
    b.start();
    return { a, b, gain, filter };
  }

  update(i, speed, throttle, alive) {
    const e = this.engines[i], t = this.ctx.currentTime;
    const rpm = 42 + speed * 5.2 + throttle * 18;
    e.a.frequency.setTargetAtTime(rpm, t, 0.05);
    e.b.frequency.setTargetAtTime(rpm / 2, t, 0.05);
    e.filter.frequency.setTargetAtTime(400 + throttle * 900 + speed * 25, t, 0.05);
    e.gain.gain.setTargetAtTime(alive ? 0.05 + throttle * 0.06 : 0, t, 0.1);
  }

  noise(i, seconds, level, cutoff) {
    const c = this.ctx, len = Math.floor(c.sampleRate * seconds);
    const buf = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0);
    for (let k = 0; k < len; k++) d[k] = (Math.random() * 2 - 1) * Math.pow(1 - k / len, 2);
    const src = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    src.buffer = buf;
    f.type = 'lowpass';
    f.frequency.value = cutoff;
    g.gain.value = level;
    src.connect(f).connect(g).connect(this.pans[i]);
    src.start();
  }

  crash(i, impact) {
    this.noise(i, 0.35, Math.min(1, impact / 15), 1800);
  }

  wreck(i) {
    this.noise(i, 1.2, 0.9, 900);
  }

  tone(i, freq, seconds, type = 'square', level = 0.15) {
    const c = this.ctx, o = c.createOscillator(), g = c.createGain(), t = c.currentTime;
    o.type = type;
    o.frequency.value = freq;
    g.gain.setValueAtTime(level, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + seconds);
    o.connect(g).connect(i === null ? this.master : this.pans[i]);
    o.start();
    o.stop(t + seconds);
  }

  boost(i) {
    this.noise(i, 0.9, 0.45, 2600);
    this.tone(i, 110, 0.6, 'sawtooth', 0.08);
  }

  gull(i) {
    const c = this.ctx, t = c.currentTime + Math.random() * 0.2, o = c.createOscillator(), g = c.createGain();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(1500, t);
    o.frequency.exponentialRampToValueAtTime(900, t + 0.28);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.035, t + 0.03);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
    o.connect(g).connect(i === null ? this.master : this.pans[i]);
    o.start(t);
    o.stop(t + 0.32);
  }

  squawk(i) {
    this.tone(i, 640, 0.07, 'square', 0.05);
    setTimeout(() => this.tone(i, 520, 0.09, 'square', 0.05), 90);
  }

  // Two notes a third apart, clipped and filtered so they buzz like a horn diaphragm; trucks get a breathy air horn.
  hornVoice(dest, kind, level) {
    const c = this.ctx, h = HORNS[kind] || HORNS.sedan, t = c.currentTime;
    const out = c.createGain(), shape = c.createWaveShaper(), body = c.createBiquadFilter(), bite = c.createBiquadFilter();
    if (!this.clip) {
      this.clip = new Float32Array(1024);
      for (let k = 0; k < 1024; k++) this.clip[k] = Math.tanh(3 * (k / 511.5 - 1));
    }
    shape.curve = this.clip;
    body.type = 'lowpass';
    body.frequency.value = h.air ? 2400 : 3600;
    bite.type = 'peaking';
    bite.frequency.value = h.air ? 900 : 2200;
    bite.Q.value = 1.2;
    bite.gain.value = 9;
    const oscs = h.notes.map((f, n) => {
      const o = c.createOscillator(), g = c.createGain();
      o.type = h.air ? 'sawtooth' : 'square';
      o.frequency.value = f;
      o.detune.value = n ? 6 : -4;
      g.gain.value = 0.45;
      o.connect(g).connect(shape);
      o.start(t);
      return o;
    });
    if (h.air) {
      const wob = c.createOscillator(), wg = c.createGain();
      wob.frequency.value = 5.5;
      wg.gain.value = 3;
      wob.connect(wg);
      oscs.forEach(o => wg.connect(o.frequency));
      wob.start(t);
      oscs.push(wob);
    }
    shape.connect(bite).connect(body).connect(out).connect(dest);
    out.gain.setValueAtTime(0, t);
    out.gain.linearRampToValueAtTime(level, t + (h.air ? 0.07 : 0.012));
    return { out, oscs, start: t, air: h.air };
  }

  hornOff(v, at = this.ctx.currentTime) {
    const end = Math.max(at, v.start + 0.12), fall = v.air ? 0.18 : 0.05;
    v.out.gain.setValueAtTime(v.out.gain.value, end);
    v.out.gain.linearRampToValueAtTime(0, end + fall);
    if (v.air) v.oscs.forEach(o => o.frequency?.linearRampToValueAtTime(o.frequency.value * 0.94, end + fall));
    v.oscs.forEach(o => o.stop(end + fall + 0.02));
  }

  // Bin truck arm: a hydraulic whine up and back, with rubbish tumbling into the hopper in between.
  binLift(i, distance) {
    const level = Math.max(0, 1 - distance / 120);
    if (level < 0.02) return;
    const c = this.ctx, t = c.currentTime, o = c.createOscillator(), f = c.createBiquadFilter(), g = c.createGain();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(70, t);
    o.frequency.linearRampToValueAtTime(125, t + 2.6);
    o.frequency.setValueAtTime(125, t + 3.4);
    o.frequency.linearRampToValueAtTime(75, t + 5.6);
    f.type = 'lowpass';
    f.frequency.value = 700;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.06 * level, t + 0.3);
    g.gain.setValueAtTime(0.06 * level, t + 5.4);
    g.gain.linearRampToValueAtTime(0, t + 5.9);
    o.connect(f).connect(g).connect(this.pans[i]);
    o.start(t);
    o.stop(t + 6);
    setTimeout(() => this.noise(i, 0.9, 0.35 * level, 1200), 2900);
  }

  // A player's horn sounds for as long as the button is held.
  hornHold(i, on, kind) {
    this.horns ||= [];
    if (on && !this.horns[i]) this.horns[i] = this.hornVoice(this.pans[i], kind, 0.16);
    else if (!on && this.horns[i]) {
      this.hornOff(this.horns[i]);
      this.horns[i] = null;
    }
  }

  // A toot from traffic, quieter the further it is from the listener.
  honk(i, kind, seconds, distance) {
    const level = 0.16 * Math.max(0, 1 - distance / 140);
    if (level < 0.01) return;
    const v = this.hornVoice(this.pans[i], kind, level);
    this.hornOff(v, this.ctx.currentTime + seconds);
  }

  beep(go) {
    this.tone(null, go ? 880 : 440, go ? 0.6 : 0.25, 'sine', 0.3);
  }

  checkpoint(i) {
    this.tone(i, 1047, 0.15, 'sine', 0.2);
  }

  fanfare() {
    [523, 659, 784, 1047].forEach((f, k) => setTimeout(() => this.tone(null, f, 0.35, 'triangle', 0.25), k * 140));
  }
}
