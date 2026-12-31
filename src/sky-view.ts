import { BackSide, Color, Mesh, ShaderMaterial, SphereGeometry, Vector3 } from 'three';

export function skyView() {
  const day = { value: 1 }, cloud = { value: 1 }, time = { value: 0 };
  const horizon = { value: new Color(0xc8dfef) };
  const mesh = new Mesh(new SphereGeometry(640, 24, 14), new ShaderMaterial({
    side: BackSide, depthWrite: false, fog: false,
    uniforms: { day, cloud, time, horizon },
    vertexShader: `
      varying vec3 vDirection;
      void main() {
        vDirection = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float day, cloud, time;
      uniform vec3 horizon;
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
        vec3 summit = mix(vec3(.008,.018,.053), vec3(.17,.42,.77), day);
        vec3 color = mix(horizon, summit, pow(elevation, .47));
        if (cloud > .001 && elevation > .04) {
          vec2 p = direction.xz * 2.25 / (elevation + .28) + vec2(time * .007, -time * .003);
          float shape = noise(p) * .60 + noise(2.03 * p + 8.0) * .29 + noise(4.08 * p + 17.0) * .11;
          float coverage = smoothstep(.58,.74,shape) * smoothstep(.04,.22,elevation) * cloud;
          color = mix(color, mix(vec3(.66,.75,.84), vec3(1.0,.99,.95), smoothstep(.52,.88, shape)), coverage * day * .85);
        }
        gl_FragColor = vec4(color, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  }));
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  return { mesh, frame(position: Vector3, sunlight: number, elapsed: number, color: Color, clouds: boolean) {
    mesh.position.copy(position);
    day.value = sunlight;
    time.value = elapsed;
    horizon.value.copy(color);
    cloud.value = clouds ? 1 : 0;
  } };
}
