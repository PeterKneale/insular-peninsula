// Playing on playground equipment: where a player sits or climbs, and how each piece moves. No rendering.
const NAMES = { swing: 'swing', slide: 'slide', roundabout: 'roundabout', seesaw: 'seesaw', climbingframe: 'climbing frame', tunnel_tube: 'tunnel',
  basketswing: 'basket swing', spinner: 'spinner', springy: 'springy rider', structure: 'play tower', balancebeam: 'balance beam', trampoline: 'trampoline' };
const REACH = { swing: 2.8, slide: 3.2, roundabout: 2.2, seesaw: 2.6, climbingframe: 2.3, tunnel_tube: 2.6,
  basketswing: 2.6, spinner: 1.8, springy: 1.6, structure: 3.4, balancebeam: 2.4, trampoline: 2.4 };
// Kinds that end by themselves: you ride them to the bottom or out the other end.
export const RIDES = new Set(['slide', 'structure', 'tunnel_tube']);
// Matches playground.js: swing bar height and seat positions, seesaw ends, slide top.
const SWING_H = 2.3, CHAIN = 1.87, SWING_SEATS = [-0.7, 0.7], SEESAW_END = 1.3, SLIDE_TOP = 1.4, HIP = 0.78;
const OMEGA = Math.sqrt(9.8 / CHAIN), BASKET_H = 2.2, BASKET_CHAIN = 1.6, BASKET_OMEGA = Math.sqrt(9.8 / BASKET_CHAIN), BEAM = 1.6;

export class Playground {
  constructor(scene, ground) {
    this.ground = ground;
    // One entry per piece of equipment, in the same order playground.js builds them.
    this.items = (scene.playgrounds || []).flatMap(pg => pg.equipment).map(e => ({
      ...e, name: NAMES[e.kind], L: e.length || (e.kind === 'tunnel_tube' ? 3 : 3.5), y0: ground.heightAt(e.x, e.z),
      state: { amps: [0.05, 0.05], phase: [0, 2], angle: 0, spin: 0, tilt: -0.22, rock: 0, rockV: 0, dip: 0 },
      riders: [],
    }));
  }

  // Local equipment coordinates (as playground.js builds them) to the world.
  world(it, lx, ly, lz) {
    const c = Math.cos(it.yaw), s = Math.sin(it.yaw);
    return { x: it.x + lx * c - lz * s, y: it.y0 + ly, z: it.z + lx * s + lz * c };
  }

  local(it, x, z) {
    const c = Math.cos(it.yaw), s = Math.sin(it.yaw), dx = x - it.x, dz = z - it.z;
    return [dx * c + dz * s, -dx * s + dz * c];
  }

  nearest(f) {
    let best = null, bd = Infinity;
    this.items.forEach((it, i) => {
      const d = Math.hypot(f.x - it.x, f.z - it.z);
      if (it.name && d < REACH[it.kind] && d < bd) { bd = d; best = i; }
    });
    return best;
  }

  hopOn(f, i) {
    const it = this.items[i], [lx, lz] = this.local(it, f.x, f.z);
    const taken = k => it.riders.some(r => r.seat === k);
    let seat = 0;
    if (it.kind === 'swing') seat = [lx < 0 ? 0 : 1, lx < 0 ? 1 : 0].find(k => !taken(k)) ?? -1;
    else if (it.kind === 'seesaw') seat = [lz > 0 ? 0 : 1, lz > 0 ? 1 : 0].find(k => !taken(k)) ?? -1;
    else if (it.kind === 'roundabout') seat = [0, 1, 2, 3].find(k => !taken(k)) ?? -1;
    else if (it.kind === 'basketswing') seat = [0, 1].find(k => !taken(k)) ?? -1;
    else if (it.kind === 'spinner' || it.kind === 'springy') seat = taken(0) ? -1 : 0;
    if (seat < 0) return false;
    const play = { i, seat, t: 0, from: [f.x, f.z], p: 0 };
    if (it.kind === 'tunnel_tube') play.dir = lz < 0 ? 1 : -1;
    if (it.kind === 'balancebeam') { play.dir = lz < 0 ? 1 : -1; play.p = -BEAM * play.dir; }
    if (it.kind === 'trampoline') Object.assign(play, { h: 0, vh: 0, dx: Math.max(-0.5, Math.min(0.5, lx * 0.3)), dz: Math.max(-0.5, Math.min(0.5, lz * 0.3)) });
    if (it.kind === 'roundabout') {
      play.offset = Math.atan2(lz, lx) - it.state.angle;
      if (it.riders.some(r => Math.cos(r.offset - play.offset) > 0.5)) play.offset += Math.PI;
    }
    it.riders.push(play);
    f.play = play;
    f.speed = 0;
    f.swim = false;
    return true;
  }

  leave(f) {
    const it = f.play && this.items[f.play.i];
    if (it) it.riders = it.riders.filter(r => r !== f.play);
    f.play = null;
  }

  clear() {
    for (const it of this.items) it.riders = [];
  }

  hopOff(f, blocked) {
    const play = f.play, it = this.items[play.i];
    it.riders = it.riders.filter(r => r !== play);
    f.play = null;
    f.pose = null;
    f.pitch = 0;
    // Step off beside it: where you got on, or around it, wherever there is room.
    const r = REACH[it.kind] - 0.6, spots = [play.from];
    for (let k = 0; k < 8; k++) spots.push([it.x + Math.cos(k * Math.PI / 4) * r, it.z + Math.sin(k * Math.PI / 4) * r]);
    const [x, z] = spots.find(([x, z]) => !blocked(x, z)) || play.from;
    f.x = x;
    f.z = z;
    f.y = this.ground.heightAt(x, z);
  }

  // Moves every piece one step, and every player on one; `riders` pairs each foot with its input.
  step(dt, riders, blocked) {
    this.items.forEach((it, i) => this.move(it, dt, riders.filter(([f]) => f.play?.i === i)));
    for (const [f, input] of riders) if (f.play) this.place(f, input, dt, blocked);
  }

  move(it, dt, on) {
    const st = it.state;
    if (it.kind === 'swing' || it.kind === 'basketswing') {
      const basket = it.kind === 'basketswing';
      for (const k of basket ? [0] : [0, 1]) {
        st.phase[k] += (basket ? BASKET_OMEGA : OMEGA) * dt;
        const [f, input] = (basket ? on.find(([, i]) => push(i)) || on[0] : on.find(([g]) => g.play.seat === k)) || [];
        const go = f ? push(input) : 0;
        // Pump in time with the swing: push forward on the way forward, back on the way back.
        const v = Math.cos(st.phase[k]);
        if (go * v > 0.2) st.amps[k] = Math.min(1.15, st.amps[k] + 0.45 * Math.abs(go) * dt);
        else st.amps[k] = Math.max(f ? 0.08 : 0.05, st.amps[k] - (f ? 0.06 : 0.15) * dt);
      }
    } else if (it.kind === 'springy') {
      // A spring that rocks back and forth; pushing in time rocks it further.
      const go = on.length ? push(on[0][1]) : 0;
      st.rockV += (-30 * st.rock - 1.5 * st.rockV + go * 6) * dt;
      st.rock = Math.max(-0.5, Math.min(0.5, st.rock + st.rockV * dt));
    } else if (it.kind === 'trampoline') {
      st.dip = on.reduce((a, [f]) => Math.max(a, f.play.h < 0.15 ? 0.15 - f.play.h : 0), 0);
    } else if (it.kind === 'roundabout' || it.kind === 'spinner') {
      const steer = on.reduce((a, [, input]) => a + (input.steer || 0), 0);
      st.spin = Math.max(-5, Math.min(5, st.spin + steer * 2.2 * dt));
      st.spin -= st.spin * 0.25 * dt;
      st.angle += st.spin * dt;
    } else if (it.kind === 'seesaw') {
      st.t = (st.t || 0) + dt;
      const want = on.length ? 0.24 * Math.sin(st.t * 1.6) : -0.22;
      st.tilt += (want - st.tilt) * Math.min(1, dt * (on.length ? 6 : 1.5));
    }
  }

  // Where a player is, how they sit or climb, and whether their turn on it is over.
  place(f, input, dt, blocked) {
    const play = f.play, it = this.items[play.i], st = it.state;
    play.t += dt;
    f.t = (f.t || 0) + dt;
    let at, heading = it.yaw, pose = 'sit', pitch = 0, moving = 0;
    if (it.kind === 'swing' || it.kind === 'basketswing') {
      const basket = it.kind === 'basketswing', k = basket ? 0 : play.seat;
      const a = st.amps[k] * Math.sin(st.phase[k]), hip = (basket ? BASKET_CHAIN : CHAIN) - 0.05;
      const x = basket ? (play.seat ? 0.25 : -0.25) : SWING_SEATS[play.seat], top = basket ? BASKET_H : SWING_H;
      at = this.world(it, x, top - hip * Math.cos(a) - HIP * Math.cos(a), -hip * Math.sin(a) - HIP * Math.sin(a));
      pitch = a;
    } else if (it.kind === 'spinner') {
      at = this.world(it, 0, 0.5 - HIP + 0.05, 0);
      heading = it.yaw + st.angle;
    } else if (it.kind === 'springy') {
      at = this.world(it, 0, 0.8 - HIP + 0.05, 0.05);
      pitch = st.rock;
    } else if (it.kind === 'balancebeam') {
      // Along the beam; off the far end when you reach it.
      play.p += push(input) * play.dir * 0.8 * dt;
      moving = Math.abs(push(input)) > 0.1 ? 1 : 0;
      if (Math.abs(play.p) > BEAM) {
        const end = this.world(it, 0, 0, Math.sign(play.p) * (BEAM + 0.8));
        play.from = [end.x, end.z];
        this.hopOff(f, blocked);
        return;
      }
      at = this.world(it, 0, 0.46, play.p);
      heading = it.yaw + (play.dir > 0 ? Math.PI : 0);
      pose = 'balance';
      pitch = Math.sin(play.t * 3) * 0.05;
    } else if (it.kind === 'trampoline') {
      // Each landing bounces you up again; pushing forward bounces higher.
      play.vh -= 9.8 * dt;
      play.h += play.vh * dt;
      if (play.h <= 0) {
        play.h = 0;
        play.top = Math.max(0.3, Math.min(2.4, (play.top || 0.3) + (push(input) > 0.2 ? 0.35 : -0.15)));
        play.vh = Math.sqrt(2 * 9.8 * play.top);
      }
      at = this.world(it, play.dx, 0.5 + play.h - (play.h < 0.15 ? 0.15 - play.h : 0), play.dz);
      pose = play.h > 0.3 ? 'jump' : 'stand';
    } else if (it.kind === 'roundabout') {
      const a = st.angle + play.offset;
      at = this.world(it, Math.cos(a) * 0.7, 0.4 - HIP + 0.05, Math.sin(a) * 0.7);
      // Facing the way it turns.
      const ahead = this.world(it, Math.cos(a) * 0.7 - Math.sin(a) * Math.sign(st.spin || 1), 0, Math.sin(a) * 0.7 + Math.cos(a) * Math.sign(st.spin || 1));
      heading = Math.atan2(ahead.x - at.x, -(ahead.z - at.z));
    } else if (it.kind === 'seesaw') {
      const e = play.seat === 0 ? SEESAW_END : -SEESAW_END;
      at = this.world(it, 0, 0.6 - e * Math.sin(st.tilt) - HIP + 0.05, e * Math.cos(st.tilt));
      if (play.seat === 1) heading += Math.PI;
      pitch = play.seat === 0 ? st.tilt : -st.tilt;
    } else if (it.kind === 'slide' || it.kind === 'structure') {
      // Up the ladder, then down the chute, then off at the bottom.
      const z0 = it.L / 2, climb = 1.6, ride = 1.3;
      if (play.t < climb) {
        const k = play.t / climb;
        at = this.world(it, 0, (SLIDE_TOP + 0.05) * k, z0 + 0.9 - 0.45 * k);
        pose = 'climb';
        moving = 1;
      } else if (play.t < climb + ride) {
        const k = ((play.t - climb) / ride) ** 1.6;
        at = this.world(it, 0, SLIDE_TOP + (0.25 - SLIDE_TOP) * k - HIP + 0.1, z0 - 0.45 + (-it.L / 2 - (z0 - 0.45)) * k);
        pitch = 0.3;
      } else {
        play.from = [this.world(it, 0, 0, -it.L / 2 - 1).x, this.world(it, 0, 0, -it.L / 2 - 1).z];
        this.hopOff(f, blocked);
        return;
      }
    } else if (it.kind === 'climbingframe') {
      play.p = Math.max(0, Math.min(1, play.p + push(input) * 0.45 * dt));
      moving = Math.abs(push(input)) > 0.1 && play.p > 0 && play.p < 1 ? 1 : 0;
      at = this.world(it, 0, 2.03 * play.p, 1.15 * (1 - play.p));
      pose = play.p >= 1 ? 'stand' : 'climb';
      if (play.p <= 0 && push(input) < -0.1) { this.hopOff(f, blocked); return; }
    } else if (it.kind === 'tunnel_tube') {
      const len = it.L + 1.2, k = Math.min(1, play.t * 1.1 / len);
      at = this.world(it, 0, 0.3, play.dir * (-len / 2 + len * k));
      heading = it.yaw + (play.dir > 0 ? Math.PI : 0);
      pose = 'crawl';
      moving = 1;
      if (k >= 1) {
        play.from = [at.x, at.z];
        this.hopOff(f, blocked);
        return;
      }
    }
    f.x = at.x;
    f.y = at.y;
    f.z = at.z;
    f.heading = heading;
    f.pose = pose;
    f.pitch = pitch;
    f.speed = moving;
    f.vx = f.vz = 0;
  }

  // Swing, seesaw and roundabout angles for playground.js, per piece.
  get poses() {
    return this.items.map(it => it.state);
  }
}

const push = input => Math.max(-1, Math.min(1, (input.throttle || 0) - (input.brake || 0) - (input.stickY || 0)));
