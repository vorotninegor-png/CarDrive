import { BackSide, Color, Mesh, ShaderMaterial, SphereGeometry, Vector3 } from 'three';

export function skyView() {
  const day = { value: 1 }, cloud = { value: 1 }, time = { value: 0 };
  const horizon = { value: new Color(0xc8dfef) };
  const sun = { value: new Vector3(-.6,.6,.4) };
  const haze = { value: 1 };
  const mesh = new Mesh(new SphereGeometry(640, 24, 14), new ShaderMaterial({
    side: BackSide, depthWrite: false, fog: false,
    uniforms: { day, cloud, time, horizon, sun, haze },
    vertexShader: `
      varying vec3 vDirection;
      void main() {
        vDirection = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float day, cloud, time;
      uniform vec3 horizon, sun;
      uniform float haze;
      varying vec3 vDirection;
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        vec4 k = vec4(0.0, 1.0, 41.0, 42.0) + dot(i, vec2(1.0, 41.0));
        vec4 h = fract(sin(k * 1.47) * 4151.283);
        return mix(mix(h.x, h.y, f.x), mix(h.z, h.w, f.x), f.y);
      }
      void main() {
        vec3 direction = normalize(vDirection);
        float elevation = max(0.0, direction.y);
        vec3 summit = mix(vec3(.009,.018,.047), vec3(.096,.31,.66), day);
        float scatter = exp(-elevation * (3.3 - haze*.46));
        float angle = max(0.0, dot(direction, sun));
        vec3 warm = mix(vec3(1.0,.37,.11),vec3(1.0,.87,.66),smoothstep(.20,.64,sun.y));
        vec3 color = mix(summit, horizon, scatter) + warm*day*(pow(angle,13.0)*.14 + pow(angle,520.0)*.46);
        color += warm * smoothstep(.99918,.99976,angle) * day * 2.8;
        if (day < .21 && elevation > .09) {
          vec2 uv = direction.xz / (elevation + .34);
          float stars = smoothstep(.70,.77,noise(uv*750.0)) * (1.0-day/.21);
          color += stars * vec3(.42,.52,.71);
        }
        if (cloud > .001 && elevation > .04) {
          vec2 p = direction.xz * 2.25 / (elevation + .28) + vec2(time * .007, -time * .003);
          float shape = noise(p) * .60 + noise(2.03 * p + 8.0) * .29 + noise(4.08 * p + 17.0) * .11;
          float coverage = smoothstep(.58,.74,shape) * smoothstep(.04,.22,elevation) * cloud;
          float light = clamp(.58 + (shape - noise(p + sun.xz*.19)) * 1.65, 0.0, 1.0);
          vec3 shaded = mix(vec3(.44,.55,.68), warm, smoothstep(.22,.86,light));
          color = mix(color, shaded * (.25 + .75 * day), coverage * .94);
        }
        gl_FragColor = vec4(color, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  }));
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  return { mesh, frame(position: Vector3, sunlight: number, elapsed: number, color: Color, clouds: boolean, direction: Vector3, foggy: boolean) {
    mesh.position.copy(position);
    day.value = sunlight;
    time.value = elapsed;
    horizon.value.copy(color);
    cloud.value = clouds ? (foggy ? .74 : 1) : 0;
    sun.value.copy(direction);
    haze.value = foggy ? 2 : 1;
  } };
}
