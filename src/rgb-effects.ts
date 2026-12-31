import { seats } from './local-race';

export type RGB = [number, number, number];
export type RgbPhase = 'setup' | 'red' | 'amber' | 'green' | 'racing';
export interface LightState {
  speed: number;
  risk: number;
  gas: boolean;
  brake: boolean;
  boost: boolean;
  flying: boolean;
  crashed: boolean;
  recovering: boolean;
  place?: number;
}
export interface LightOptions { brightness: number; smooth: boolean; flash: boolean }

function unpack(color: number): RGB { return [color >> 16, color >> 8 & 255, color & 255]; }
function mix(a: RGB, b: RGB, t: number): RGB {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}
function scale(c: RGB, value: number): RGB { return [c[0] * value, c[1] * value, c[2] * value]; }
const black: RGB = [0, 0, 0];

export function keyboardLights() {
  const history = seats.map(() => ({ crashed: false, crashAt: 0, boost: false, boostAt: -Infinity, pair: [black, black] as RGB[] }));
  let last = 0;
  return (count: number, phase: RgbPhase, states: readonly LightState[], now: number, options: LightOptions) => {
    const elapsed = last ? Math.max(0, Math.min(.25, now - last)) : .05;
    last = now;
    const smooth = options.smooth ? 1 - Math.exp(-elapsed * 15) : 1;
    const pulse = (hz: number) => options.flash ? .5 - .5 * Math.cos(now * hz * Math.PI * 2) : .62;
    return seats.flatMap((seat, i) => {
      const car = states[i];
      const memo = history[i];
      if (car?.crashed && !memo.crashed) memo.crashAt = now;
      if (car?.boost && !memo.boost) memo.boostAt = now;
      memo.crashed = !!car?.crashed;
      memo.boost = !!car?.boost;
      const base = unpack(seat.color);
      let pair = [base, base];
      if (i >= count) pair = [black, black];
      else if (car?.place) {
        const medal = car.place === 1 ? scale([255, 202, 46], .74 + .26 * pulse(1.1))
          : car.place === 2 ? [207, 225, 239] as RGB : car.place === 3 ? [210, 110, 48] as RGB : scale(base, .37);
        pair = [medal, medal];
      } else if (car?.crashed || car?.recovering) {
        const color: RGB = car.crashed && now - memo.crashAt < .55 ? scale([255, 20, 12], .45 + .55 * pulse(2.5)) : scale(base, .19);
        pair = [color, color];
      } else if (phase === 'red' || phase === 'amber' || phase === 'green') {
        const color: RGB = phase === 'red' ? [255, 0, 0] : phase === 'amber' ? [255, 190, 0] : [8, 255, 38];
        pair = [color, color];
      } else if (car && car.risk > .80) {
        const lit = scale(mix(base, [255, 55, 8], .35), .51 + .49 * pulse(2.5));
        pair = [lit, lit];
      } else if (car?.boost) {
        const intensity = Math.max(0, 1 - (now - memo.boostAt) / 1.4);
        const lit = mix(base, [72, 222, 255], intensity);
        pair = [lit, lit];
      } else if (car?.flying) pair = [mix(base, [235, 248, 255], .28), mix(base, [235, 248, 255], .28)];
      else if (car && car.risk > .30) {
        const lit = scale(mix(base, [255, 55, 8], .14), .51 + .49 * pulse(car.risk > .60 ? 1.6 : .85));
        pair = [lit, lit];
      } else if (car) pair = [car.gas ? mix(base, [230, 248, 255], .13 + .16 * Math.min(1, car.speed / 42)) : scale(base, .67),
        scale(base, car.brake ? .28 : .67)];
      memo.pair = pair.map((color, key) => mix(memo.pair[key], color, smooth));
      return memo.pair.map(c => scale(c, Math.max(0, Math.min(1, options.brightness))).map(Math.round) as RGB);
    });
  };
}
