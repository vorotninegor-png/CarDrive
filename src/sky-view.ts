import { BackSide, Color, Mesh, ShaderMaterial, SphereGeometry, Vector3 } from 'three';

export function skyView() {
  const day = { value: 1 }, cloud = { value: 1 }, time = { value: 0 };
  const horizon = { value: new Color(0xc8dfef) };
  const sun = { value: new Vector3(-.6,.6,.4) };
  const haze = { value: 1 }, quality = { value: 0 }, overcast = { value: 0 };
  const mesh = new Mesh(new SphereGeometry(640, 24, 14), new ShaderMaterial({
    side: BackSide, depthWrite: false, fog: false,
    uniforms: { day, cloud, time, horizon, sun, haze, quality, overcast },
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
      uniform float haze, quality, overcast;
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
        float scatterAngle = max(.016,1.58-1.52*angle);
        color += day*warm*.008*pow(scatterAngle,-1.34)*(1.0-elevation*.63);
        color = mix(color,horizon*.72,overcast*.68);
        if (day < .21 && elevation > .09) {
          vec2 uv = direction.xz / (elevation + .34);
          float stars = smoothstep(.70,.77,noise(uv*750.0)) * (1.0-day/.21);
          color += stars * vec3(.42,.52,.71);
        }
        if (cloud > .001 && elevation > .04) {
          vec2 p = direction.xz * 2.25 / (elevation + .28) + vec2(time * .007, -time * .003);
          vec2 warp = vec2(noise(p*.73),noise(p*.93+8.));
          p += warp*1.4;
          float shape = noise(p)*.54 + noise(2.03*p+8.)*.25 + noise(4.08*p+17.)*.13;
          if (quality>1.5) shape += noise(8.12*p+warp)*.055+noise(16.3*p)*.025;
          if (quality>3.5) shape += (noise(32.5*p)-.5)*.031 + (noise(68.*p)-.5)*.015;
          float mass = smoothstep(.49-overcast*.29,.76-overcast*.18,shape);
          float coverage = mass * smoothstep(.035,.19,elevation) * cloud;
          float shadow = 0.;
          for(int i=1;i<=5;i++){
            vec2 q=p+sun.xz*(.12*float(i));
            shadow += smoothstep(.48,.71,noise(q)*.68+noise(2.03*q+8.)*.32)*.2;
          }
          float edgeLight = pow(angle,8.)*(1.-mass)*1.9;
          vec3 shaded = mix(vec3(.29,.37,.49),warm*1.32,clamp(1.-shadow*.86+edgeLight,0.,1.));
          color = mix(color, shaded * (.13 + .87 * day)*(1.-.4*overcast), coverage);
          color += warm*day*pow(angle,19.)*.28*(1.-shadow)*smoothstep(.05,.29,elevation);
        }
        gl_FragColor = vec4(color, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  }));
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  return { mesh, frame(position: Vector3, sunlight: number, elapsed: number, color: Color, clouds: boolean, direction: Vector3, foggy: boolean, tier: number, weather: number) {
    mesh.position.copy(position);
    day.value = sunlight;
    time.value = elapsed;
    horizon.value.copy(color);
    cloud.value = clouds ? (foggy ? .74 : 1) : 0;
    sun.value.copy(direction);
    quality.value = tier;
    overcast.value = foggy ? .96 : (1-weather)*2.6;
    haze.value = foggy ? 2 : 1;
  } };
}
