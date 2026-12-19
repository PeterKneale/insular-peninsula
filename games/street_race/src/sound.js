// Synthesised engine, crash, horn and countdown sounds; player 1 on the left speaker, player 2 on the right.
const PAN = [-0.7, 0.7, -0.7, 0.7];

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

  squawk(i) {
    this.tone(i, 640, 0.07, 'square', 0.05);
    setTimeout(() => this.tone(i, 520, 0.09, 'square', 0.05), 90);
  }

  horn(i) {
    this.tone(i, 392, 0.4, 'square', 0.12);
    this.tone(i, 494, 0.4, 'square', 0.1);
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
