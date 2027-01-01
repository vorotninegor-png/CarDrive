import {
  BufferGeometry, CircleGeometry, Color, DoubleSide, Float32BufferAttribute, Group, Matrix4, Mesh, ShaderMaterial, UniformsUtils, Vector3,
} from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import type { TerrainData } from './terrain-field';

const shader = {
  uniforms: {
    color: { value: new Color(0x14445a) }, uSun: { value: new Vector3(-.55, .8, .36) }, uSky: { value: new Color(0xcedfe9) },
    uDay: { value: 1 }, uTime: { value: 0 }, uReflect: { value: 0 }, uRiver: { value: 0 },
    textureMatrix: { value: new Matrix4() }, tDiffuse: { value: null },
  },
  vertexShader: `
    uniform mat4 textureMatrix;
    attribute float bank;
    varying vec3 waterPoint;
    varying vec4 translated;
    varying float shore;
    void main() {
      waterPoint = (modelMatrix * vec4(position, 1.0)).xyz;
      translated = textureMatrix * vec4(position, 1.0);
      shore = bank;
      gl_Position = projectionMatrix * viewMatrix * vec4(waterPoint, 1.0);
    }
  `,
  fragmentShader: `
    uniform vec3 color, uSun, uSky;
    uniform float uTime, uDay, uReflect, uRiver;
    uniform sampler2D tDiffuse;
    varying vec3 waterPoint;
    varying vec4 translated;
    varying float shore;
    void main() {
      vec2 p = waterPoint.xz;
      float first = dot(p, vec2(.58,.42)) - uTime * 2.5;
      float second = dot(p, vec2(-.37,.72)) - uTime * 1.15;
      float small = dot(p, vec2(.83,-.91)) + uTime * 3.2;
      vec3 normal = normalize(vec3(cos(first)*.032 - cos(second)*.025 + cos(small)*.014,
        1.0, cos(first)*.024 + cos(second)*.041 + cos(small)*.015));
      vec3 view = normalize(cameraPosition - waterPoint);
      float fresnel = .035 + .965 * pow(1.0 - clamp(dot(view, normal), 0.0, 1.0), 4.0);
      vec3 reflected = reflect(-view, normal);
      vec3 sky = mix(uSky, vec3(.12,.34,.60) * (.25 + .75*uDay), max(0.0,reflected.y)*.65);
      if (uReflect > .0) {
        vec2 uv = translated.xy / max(.001, translated.w) + normal.xz*.07;
        sky = mix(sky, texture2D(tDiffuse, clamp(uv,.002,.998)).rgb, uReflect);
      }
      float sun = dot(reflect(-uSun, normal), view);
      float specular = pow(max(0.0,sun),95.0)*uDay*1.35;
      float caustics = pow(.5 + .5*sin(first * 2.1 + sin(second*2.7)), 5.0) * (1.0-shore);
      float shallows = (1.0 - smoothstep(.08,.70,shore));
      vec2 bottom = p + normal.xz * (1.1 + shore*6.7);
      float sediment = .5 + .5*sin(dot(bottom,vec2(.46,.22)) + sin(bottom.y*.44));
      vec3 bed = mix(color, vec3(.15,.26,.18) + sediment*.053, shallows*.72);
      float foam = (1.0 - smoothstep(.02,.13,shore)) * smoothstep(.14,.81,sin(first+second*.47)*.5+.5) * uRiver;
      vec3 lit = mix(bed*(.25+.75*uDay) + caustics*.038*uDay, sky, fresnel*.88+.18)
        + vec3(1.0,.84,.60)*specular + foam*vec3(.30,.39,.39)*uDay;
      gl_FragColor = vec4(lit, .88 + fresnel*.12);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }
  `,
};
type WaterLight = { direction: Vector3; sky: Color; daylight: number; time: number };

export function waterView(data: TerrainData, floor: number, tier: number) {
  const group = new Group();
  const materials: ShaderMaterial[] = [];
  let mirror: Reflector | undefined;
  let nextReflection = -Infinity;
  let reflectionReady = false;
  let reflectionEnabled = false;
  let time = 0;
  let lakeMesh: Mesh<BufferGeometry, ShaderMaterial> | undefined;
  const waterMeshes: BufferGeometry[] = [];
  for (const course of [data.river, data.stream ?? []]) {
    if (!course.length) continue;
    const wet = new BufferGeometry();
    waterMeshes.push(wet);
    const positions: number[] = [], faces: number[] = [], banks: number[] = [];
    const strips = 4;
    for (const [i, point] of course.entries()) {
      const previous = course[Math.max(0, i - 1)], next = course[Math.min(course.length - 1, i + 1)];
      const dx = next.x - previous.x, dz = next.z - previous.z, length = Math.hypot(dx, dz) || 1;
      const end = Math.max(.17, Math.min(1, i / 3, (course.length - 1 - i) / 3));
      const width = point.width * (.81 + .14 * Math.sin(i / 11)) * end;
      for (let j = 0; j <= strips; j++) {
        const across = j / strips * 2 - 1;
        positions.push(point.x + across * dz / length * width, floor + (point.level ?? .64), point.z - across * dx / length * width);
        banks.push(1 - Math.abs(across));
        if (i && j) {
          const index = i * (strips + 1) + j;
          faces.push(index, index - 1, index - strips - 2, index - strips - 2, index - strips - 1, index);
        }
      }
    }
    wet.setAttribute('position', new Float32BufferAttribute(positions, 3));
    wet.setAttribute('bank', new Float32BufferAttribute(banks, 1));
    wet.setIndex(faces);
    const flowing = new ShaderMaterial({ ...shader, uniforms: UniformsUtils.clone(shader.uniforms), side: DoubleSide });
    flowing.uniforms.uRiver.value = 1;
    materials.push(flowing);
    group.add(new Mesh(wet, flowing));
  }
  if (data.lake) {
    const lake = data.lake;
    const geometry = new CircleGeometry(1, tier < 2 ? 40 : 80);
    const vertices = geometry.getAttribute('position');
    for (let i = 1; i < vertices.count; i++) {
      const x = vertices.getX(i), y = vertices.getY(i), angle = Math.atan2(-y, x);
      const shore = 1 + .071*Math.sin(angle*3+.8) + .048*Math.cos(angle*5+.4);
      vertices.setXY(i, x * shore, y * shore);
    }
    geometry.setAttribute('bank', new Float32BufferAttribute(Float32Array.from({ length: vertices.count },
      (_, i) => i ? 0 : 1), 1));
    if (tier >= 4) {
      mirror = new Reflector(geometry, { shader, textureWidth: tier === 5 ? 768 : 512, textureHeight: tier === 5 ? 512 : 384, multisample: 0 });
      const reflect = mirror.onBeforeRender;
      const material = mirror.material as ShaderMaterial;
      mirror.onBeforeRender = function (renderer, scene, camera, geo, mat, renderGroup) {
        if (reflectionEnabled && time >= nextReflection && camera.position.distanceTo(this.position) < 720) {
          nextReflection = time + .125;
          reflect.call(this, renderer, scene, camera, geo, mat, renderGroup);
          reflectionReady = true;
        }
        material.uniforms.uReflect.value = reflectionEnabled && reflectionReady ? .74 : 0;
      };
      lakeMesh = mirror as unknown as Mesh<BufferGeometry, ShaderMaterial>;
    } else {
      const material = new ShaderMaterial({ ...shader, uniforms: UniformsUtils.clone(shader.uniforms) });
      lakeMesh = new Mesh(geometry, material);
    }
    lakeMesh.rotation.x = -Math.PI / 2;
    lakeMesh.position.set(lake.x, floor + lake.level + .007, lake.z);
    lakeMesh.scale.set(lake.radiusX * 1.025, lake.radiusZ * 1.025, 1);
    materials.push(lakeMesh.material);
    group.add(lakeMesh);
  }
  for (const material of materials) {
    material.transparent = true;
    material.depthWrite = false;
  }
  return { group, update(light: WaterLight, canReflect: boolean, waves: boolean) {
    time = light.time;
    reflectionEnabled = canReflect;
    for (const { uniforms } of materials) {
      uniforms.uSun.value.copy(light.direction);
      uniforms.uSky.value.copy(light.sky);
      uniforms.uDay.value = light.daylight;
      uniforms.uTime.value = waves ? light.time : 0;
    }
  }, dispose() {
    waterMeshes.forEach(geometry => geometry.dispose());
    lakeMesh?.geometry.dispose();
    if (mirror) mirror.dispose();
    for (const material of materials) if (material !== mirror?.material) material.dispose();
  } };
}
