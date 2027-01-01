const smooth = (s: number) => s * s * s * (s * (s * 6 - 15) + 10);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const directions = [[1, 0], [-1, 0], [0, 1], [0, -1], [.707, .707], [-.707, .707], [.707, -.707], [-.707, -.707]];

export function landscapeNoise(seed: number) {
  function gradient(x: number, z: number, dx: number, dz: number) {
    let hash = Math.imul(x ^ seed, 0x27d4eb2d) ^ Math.imul(z, 0x165667b1);
    hash = Math.imul(hash ^ hash >>> 15, 0x85ebca6b);
    const direction = directions[(hash ^ hash >>> 13) & 7];
    return direction[0] * dx + direction[1] * dz;
  }
  function perlin(x: number, z: number) {
    const i = Math.floor(x), j = Math.floor(z), dx = x - i, dz = z - j;
    return mix(mix(gradient(i, j, dx, dz), gradient(i + 1, j, dx - 1, dz), smooth(dx)),
      mix(gradient(i, j + 1, dx, dz - 1), gradient(i + 1, j + 1, dx - 1, dz - 1), smooth(dx)), smooth(dz));
  }
  function simplex(x: number, z: number) {
    const skew = (x + z) * .3660254038;
    const i = Math.floor(x + skew), j = Math.floor(z + skew);
    const unskew = (i + j) * .2113248654;
    const dx = x - i + unskew, dz = z - j + unskew;
    const a = Number(dx > dz), b = 1 - a;
    function corner(col: number, row: number, u: number, v: number) {
      const weight = Math.max(0, .5 - u * u - v * v);
      return weight ** 4 * gradient(col, row, u, v);
    }
    return (corner(i, j, dx, dz) + corner(i + a, j + b, dx - a + .2113248654, dz - b + .2113248654)
      + corner(i + 1, j + 1, dx - .5773502692, dz - .5773502692)) * 70;
  }
  function fractal(x: number, z: number) {
    return perlin(x, z) * .58 + perlin(x * 2.07 + 16, z * 2.07) * .27 + simplex(x * 4.2, z * 4.2 + 9) * .15;
  }
  function ridge(x: number, z: number) {
    let sum = 0, weight = 1;
    for (let i = 0; i < 4; i++) {
      const signal = simplex(x, z);
      const crest = Math.sqrt(signal ** 2 + .048) - .219;
      const peak = Math.max(0, 1 - crest * 1.32) ** 2;
      sum += weight * peak;
      weight *= .32 * (.57 + peak * .43);
      x = x * 2.08 + 5;
      z = z * 2.08 - 13;
    }
    return sum * .6;
  }
  return { perlin, simplex, fractal, ridge };
}

// Pass rainfall downhill and deposit sediment where flow slows; steep faces also shed loose rock.
export function erodeTerrain(height: Float32Array, width: number, step: number, iterations: number) {
  let flow = new Float32Array(height.length).fill(1);
  let sediment = new Float32Array(height.length);
  // Recompute drainage as the slopes change. Diagonals are longer by sqrt(2).
  const neighbors = [-1, 1, -width, width, -width-1, -width+1, width-1, width+1];
  const fall = new Float32Array(height.length);
  for (let iteration = 0; iteration < iterations; iteration++) {
    const nextFlow = new Float32Array(height.length).fill(1);
    const nextSediment = new Float32Array(height.length);
    fall.fill(0);
    for (let j = 1; j < width - 1; j++) for (let i = 1; i < width - 1; i++) {
      const index = j * width + i;
      let next = index, difference = 0;
      for (let k = 0; k < 8; k++) {
        const n = index + neighbors[k];
        const slope = (height[index] - height[n]) * (k < 4 ? 1 : Math.SQRT1_2);
        if (slope > difference) { difference = slope; next = n; }
        const loose = Math.max(0, slope - step * .79) * .038;
        fall[index] -= loose;
        fall[n] += loose;
      }
      if (!difference) { fall[index] += sediment[index] * .34; continue; }
      const capacity = Math.min(1.5, difference * .08) * Math.log1p(flow[index]) * .39;
      const transported = Math.max(0, sediment[index] + (capacity - sediment[index]) * .31);
      const scree = Math.max(0, difference - step * .85) * .067;
      fall[index] += sediment[index] - transported - scree;
      fall[next] += scree;
      nextFlow[next] += flow[index] * .81;
      nextSediment[next] += transported * .93;
    }
    for (let index = 0; index < height.length; index++) height[index] = Math.max(0, height[index] + fall[index]);
    flow = nextFlow;
    sediment = nextSediment;
  }
}
