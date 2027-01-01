import {
  DataTexture, EquirectangularReflectionMapping, FloatType, PMREMGenerator, RGBAFormat, Vector3, WebGLRenderer,
} from 'three';

export function environmentLight(renderer: WebGLRenderer) {
  const sources = new Map<number, ReturnType<PMREMGenerator['fromEquirectangular']>>();
  return (daylight: number) => {
    const key = daylight > .66 ? 2 : daylight > .15 ? 1 : 0;
    const cached = sources.get(key);
    if (cached) return cached.texture;
    const width = 128, height = 64;
    const pixels = new Float32Array(width * height * 4);
    const sun = new Vector3(-.72, [.18, .24, .73][key], .39).normalize();
    const ray = new Vector3();
    const tint = [[.05, .08, .18], [.54, .33, .24], [.34, .55, .81]][key];
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const polar = y / height * Math.PI, longitude = x / width * Math.PI * 2;
      ray.set(Math.sin(polar) * Math.cos(longitude), Math.cos(polar), Math.sin(polar) * Math.sin(longitude));
      const halo = Math.max(0, ray.dot(sun)) ** 94 * key * 1.8;
      const hemisphere = .19 + Math.max(0, ray.y) * .79;
      const horizon = 1 - Math.abs(ray.y);
      const index = (y * width + x) * 4;
      for (let channel = 0; channel < 3; channel++) {
        pixels[index + channel] = tint[channel] * hemisphere + horizon ** 4 * (key ? .17 : .013)
          + halo * [1, .80, .57][channel];
      }
      pixels[index + 3] = 1;
    }
    const source = new DataTexture(pixels, width, height, RGBAFormat, FloatType);
    source.mapping = EquirectangularReflectionMapping;
    source.needsUpdate = true;
    const generator = new PMREMGenerator(renderer);
    const target = generator.fromEquirectangular(source);
    generator.dispose();
    source.dispose();
    sources.set(key, target);
    return target.texture;
  };
}
