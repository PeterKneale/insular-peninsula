// Xbox controllers via the browser Gamepad API (standard mapping), with a keyboard fallback per seat.
const BTN = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, VIEW: 8, MENU: 9 };
const DEADZONE = 0.15;
const KEYS = [
  { up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD', handbrake: 'Space', reset: 'KeyR', horn: 'KeyQ', start: 'Digit1', boost: 'KeyE', exit: 'KeyF' },
  { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', handbrake: 'Period', reset: 'Comma', horn: 'Slash', start: 'Digit2', boost: 'ShiftRight', exit: 'Quote' },
];

const dead = v => (Math.abs(v) < DEADZONE ? 0 : Math.sign(v) * (Math.abs(v) - DEADZONE) / (1 - DEADZONE));
const value = b => (b ? (typeof b === 'object' ? b.value : b) : 0);

export class Controls {
  constructor() {
    this.keys = new Set();
    this.swapped = false;
    this.prev = [{}, {}, {}, {}];
    this.pads = [null, null, null, null];
    addEventListener('keydown', e => { this.keys.add(e.code); if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault(); });
    addEventListener('keyup', e => this.keys.delete(e.code));
    // A key released while the page is in the background never sends keyup.
    addEventListener('blur', () => this.keys.clear());
    document.addEventListener('visibilitychange', () => this.keys.clear());
  }

  poll() {
    const found = [...(navigator.getGamepads?.() || [])].filter(g => g && g.connected);
    const seats = this.swapped ? [found[1], found[0], found[2], found[3]] : found.slice(0, 4).concat([null, null, null, null]).slice(0, 4);
    this.pads = seats.map(g => g || null);
    return seats.map((g, i) => this.read(i, g));
  }

  read(seat, g) {
    // Players 3 and 4 have controllers only.
    const k = KEYS[seat] || {}, on = c => c !== undefined && this.keys.has(c);
    const keys = {
      throttle: on(k.up) ? 1 : 0, brake: on(k.down) ? 1 : 0, steer: (on(k.right) ? 1 : 0) - (on(k.left) ? 1 : 0),
      handbrake: on(k.handbrake), resetHeld: on(k.reset), hornHeld: on(k.horn),
      boostHeld: on(k.boost), exitHeld: on(k.exit), stickY: 0,
      startHeld: on(k.start) || (seat === 0 && on('Enter')), viewHeld: seat < 2 && on('Tab'), aHeld: on(k.handbrake) || on(k.start) || (seat === 0 && on('Enter')),
      modeHeld: seat < 2 && on('KeyM'),
      prevHeld: seat < 2 && on('BracketLeft'), nextHeld: seat < 2 && (on('BracketRight') || on('KeyT')),
      name: null,
    };
    let s = keys;
    if (g) {
      const b = g.buttons, ax = g.axes;
      s = {
        throttle: value(b[BTN.RT]), brake: value(b[BTN.LT]), steer: dead(ax[0] || 0),
        handbrake: value(b[BTN.A]) > 0.5 || value(b[BTN.RB]) > 0.5,
        resetHeld: value(b[BTN.Y]) > 0.5, hornHeld: value(b[BTN.B]) > 0.5,
        boostHeld: value(b[BTN.X]) > 0.5, exitHeld: value(b[BTN.LB]) > 0.5, stickY: dead(ax[1] || 0),
        startHeld: value(b[BTN.MENU]) > 0.5, viewHeld: value(b[BTN.VIEW]) > 0.5, aHeld: value(b[BTN.A]) > 0.5,
        prevHeld: value(b[BTN.LB]) > 0.5, nextHeld: value(b[BTN.RB]) > 0.5, modeHeld: false,
        name: g.id.replace(/\(.*?\)/g, '').trim() || 'Controller',
      };
      // The keyboard still drives this seat alongside its controller.
      for (const f of ['throttle', 'brake']) s[f] = Math.max(s[f], keys[f]);
      if (keys.steer) s.steer = keys.steer;
      for (const f of ['handbrake', 'resetHeld', 'hornHeld', 'boostHeld', 'exitHeld', 'startHeld', 'viewHeld', 'aHeld', 'prevHeld', 'nextHeld', 'modeHeld']) s[f] ||= keys[f];
    }
    const p = this.prev[seat];
    s.reset = s.resetHeld && !p.resetHeld;
    s.start = s.startHeld && !p.startHeld;
    s.view = s.viewHeld && !p.viewHeld;
    s.a = s.aHeld && !p.aHeld;
    s.horn = s.hornHeld && !p.hornHeld;
    s.boost = s.boostHeld && !p.boostHeld;
    s.exit = s.exitHeld && !p.exitHeld;
    s.prev = s.prevHeld && !p.prevHeld;
    s.next = s.nextHeld && !p.nextHeld;
    s.mode = (s.modeHeld || s.boostHeld) && !(p.modeHeld || p.boostHeld);
    this.prev[seat] = s;
    return s;
  }

  rumble(seat, strength, ms) {
    const g = this.pads[seat];
    g?.vibrationActuator?.playEffect?.('dual-rumble', {
      duration: ms, strongMagnitude: Math.min(1, strength), weakMagnitude: Math.min(1, strength * 0.7),
    }).catch(() => {});
  }
}
