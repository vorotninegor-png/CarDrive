import {
  BufferGeometry, CircleGeometry, Color, DoubleSide, Float32BufferAttribute, Group, Matrix4, Mesh, Points, ShaderMaterial, UniformsUtils, Vector3,
} from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import type { TerrainData } from './terrain-field';

const shader = {
  uniforms: {
    color: { value: new Color(0x14445a) }, uSun: { value: new Vector3(-.55, .8, .36) }, uSky: { value: new Color(0xcedfe9) },
    uDetail: { value: 0 }, uDay: { value: 1 }, uTime: { value: 0 }, uReflect: { value: 0 }, uRiver: { value: 0 }, uIce: { value: 0 }, uOcean: { value: 0 },
    textureMatrix: { value: new Matrix4() }, tDiffuse: { value: null },
  },
  vertexShader: `
    uniform mat4 textureMatrix;
    attribute float bank;
    uniform float uTime, uOcean, uIce, uDetail;
    varying vec3 waterPoint;
    varying vec4 translated;
    varying float shore;
    void main() {
      waterPoint = (modelMatrix * vec4(position, 1.0)).xyz;
      float swell = sin(waterPoint.x*.17+waterPoint.z*.23-uTime*1.75)
        + .43*sin(waterPoint.x*.39-waterPoint.z*.11-uTime*2.4);
      waterPoint.y += swell * smoothstep(.012,.36,bank) * mix(.035,.22,uOcean)*uDetail*(1.0-uIce);
      translated = textureMatrix * vec4(position, 1.0);
      shore = bank;
      gl_Position = projectionMatrix * viewMatrix * vec4(waterPoint, 1.0);
    }
  `,
  fragmentShader: `
    uniform vec3 color, uSun, uSky;
    uniform float uDetail, uTime, uDay, uReflect, uRiver, uIce, uOcean;
    uniform sampler2D tDiffuse;
    varying vec3 waterPoint;
    varying vec4 translated;
    varying float shore;
    vec2 cellHash(vec2 p) {
      return fract(sin(vec2(dot(p,vec2(131.25,297.16)),dot(p,vec2(269.5,183.3))))*8371.847);
    }
    float noiseWater(vec2 p) {
      vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
      return mix(mix(cellHash(i).x,cellHash(i+vec2(1,0)).x,f.x),
        mix(cellHash(i+vec2(0,1)).x,cellHash(i+1.).x,f.x),f.y);
    }
    float fracture(vec2 p) {
      vec2 cell=floor(p), xy=fract(p);
      float first=10.0, second=10.0;
      for (int j=-1;j<=1;j++) for(int i=-1;i<=1;i++) {
        vec2 shift=vec2(float(i),float(j));
        vec2 delta=shift+cellHash(cell+shift)*.82+.09-xy;
        float value=dot(delta,delta);
        if(value<first){second=first;first=value;}else second=min(second,value);
      }
      return 1.0-smoothstep(.008,.04,sqrt(second)-sqrt(first));
    }
    void main() {
      vec2 p = waterPoint.xz;
      if(uIce > .5){
        vec2 cells = mat2(.91,-.39,.39,.91)*p*.087;
        float fissures=fracture(cells+vec2(sin(p.y*.23),cos(p.x*.17))*.16);
        float micro=fracture(cells*2.7+2.7)*.49;
        float frost=(sin(p.x*.29+sin(p.y*.47))*sin(p.y*.20)+1.0)*.5;
        float glancing=pow(1.0-clamp(normalize(cameraPosition-waterPoint).y,0.0,1.0),2.6);
        vec3 ice=mix(vec3(.029,.105,.17),vec3(.39,.62,.75),glancing*.42+frost*.13)
          + vec3(.61,.77,.85)*max(fissures,micro)*(.15+.45*uDay);
        ice=mix(ice,vec3(.62,.75,.80),(1.0-smoothstep(.04,.31,shore))*.53);
        gl_FragColor=vec4(ice*(.38+.62*uDay),1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        return;
      }
      vec2 drift = vec2(sin(p.y*.041 + sin(p.x*.028)),cos(p.x*.039 + sin(p.y*.018)));
      vec2 water = p + drift * mix(.91,6.8,uOcean);
      float first = dot(water, vec2(.58,.42)) * (1.0-uOcean*.68) - uTime * (2.5-uOcean*.71);
      float second = dot(water, vec2(-.37,.72)) - uTime * 1.15;
      float small = dot(p, vec2(.83,-.91)) + uTime * 3.2;
      float a = cos(first)*(1.0-smoothstep(.72,2.7,fwidth(first)));
      float b = cos(second)*(1.0-smoothstep(.72,2.7,fwidth(second)));
      float c = cos(small)*(1.0-smoothstep(.50,1.9,fwidth(small)));
      vec3 normal = normalize(vec3(a*.032 - b*.025 + c*.014, 1.0, a*.024 + b*.041 + c*.015));
      float cascade = smoothstep(.26,.78,abs(normalize(cross(dFdx(waterPoint),dFdy(waterPoint))).x)
        + abs(normalize(cross(dFdx(waterPoint),dFdy(waterPoint))).z));
      float flecks = noiseWater(p*1.8 + vec2(uTime*.39,-uTime*.76));
      normal.xz += vec2(sin(first*4.2+flecks*3.),cos(second*3.71+flecks*4.))*.036*uDetail
        * (1.-smoothstep(30.,165.,distance(waterPoint,cameraPosition)));
      normal = normalize(normal);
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
      float ripples = sin(first+second*.47)*.5+.5;
      float foam = (1.0 - smoothstep(.02,.13,shore)) * smoothstep(.14,.81,ripples) * uRiver;
      float breaking = (1.0-smoothstep(.012,.19,shore))*smoothstep(.31,.77,
        sin(p.x*.29 + p.y*.075 + uTime*2.4 + sin(p.y*.51))*.52+.48);
      foam += breaking*(.32+uOcean*.65)*(.45+.88*flecks);
      foam += cascade*uRiver*(1.0-smoothstep(.0,.90,fracture(vec2(p.x*1.4,waterPoint.y*.18+uTime*2.))))*.97;
      bed = mix(vec3(.058,.34,.33),bed,smoothstep(.0,.41,shore));
      foam *= 1.0-smoothstep(.38,2.0,max(fwidth(first),fwidth(second)));
      vec3 lit = mix(bed*(.25+.75*uDay) + caustics*.038*uDay, sky, fresnel*.76+.10)
        + vec3(1.0,.84,.60)*specular + foam*vec3(.30,.39,.39)*uDay;
      gl_FragColor = vec4(lit, mix(.40,.94,smoothstep(.0,.35,shore)) + .12*fresnel + .3*foam);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }
  `,
};
type WaterLight = { direction: Vector3; sky: Color; daylight: number; time: number };

export function waterView(data: TerrainData, floor: number, tier: number, reflectionTier = tier) {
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
    const strips = [3,4,6,10,14,20][tier];
    const insideLake = (x: number,z: number) => data.lake && Math.hypot((x-data.lake.x)/data.lake.radiusX,
      (z-data.lake.z)/data.lake.radiusZ) < .88;
    for (const [i, point] of course.entries()) {
      const previous = course[Math.max(0, i - 1)], next = course[Math.min(course.length - 1, i + 1)];
      const dx = next.x - previous.x, dz = next.z - previous.z, length = Math.hypot(dx, dz) || 1;
      const end = Math.max(.17, Math.min(1, i / 3, (course.length - 1 - i) / 3));
      const width = point.width * (.81 + .14 * Math.sin(i / 11)) * end;
      for (let j = 0; j <= strips; j++) {
        const across = j / strips * 2 - 1;
        positions.push(point.x + across * dz / length * width, floor + (point.level ?? .64), point.z - across * dx / length * width);
        banks.push(1 - Math.abs(across));
        if (i && j && !(insideLake(point.x,point.z) && insideLake(previous.x,previous.z))) {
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
    if (data.frost && course === data.stream) flowing.uniforms.uIce.value = 1;
    materials.push(flowing);
    group.add(new Mesh(wet, flowing));
  }
  let spray: Points<BufferGeometry,ShaderMaterial> | undefined;
  if (tier>=2 && data.stream && !data.frost) {
    const drops:number[]=[];
    for (let i=1;i<data.stream.length;i++) {
      const a=data.stream[i-1], b=data.stream[i];
      if ((a.level??0)-(b.level??0)<2) continue;
      for(let j=0;j<24*tier;j++){
        const angle=j*2.39996, r=b.width*Math.sqrt((j+.4)/(24*tier))*.81;
        drops.push(b.x+Math.cos(angle)*r,floor+(b.level??.64),b.z+Math.sin(angle)*r);
      }
    }
    if(drops.length){
      const geo=new BufferGeometry();
      geo.setAttribute('position',new Float32BufferAttribute(drops,3));
      const mat=new ShaderMaterial({
        uniforms:{clock:{value:0},light:{value:1}}, transparent:true,depthWrite:false,
        vertexShader:`
          uniform float clock;
          varying float opacity;
          void main(){
            float seed=dot(position.xz,vec2(.73,2.71));
            float t=fract(clock*(.75+.26*sin(seed))+seed);
            vec3 p=position+vec3(sin(seed)*t,5.3*t*(1.-t),cos(seed)*t);
            vec4 eye=modelViewMatrix*vec4(p,1.);
            opacity=(1.-t)*.54;
            gl_Position=projectionMatrix*eye;
            gl_PointSize=clamp((260.+t*410.)/max(1.,-eye.z),1.,48.);
          }`,
        fragmentShader:`
          uniform float light;
          varying float opacity;
          void main(){
            gl_FragColor=vec4(vec3(.72,.88,.94)*light,opacity*(1.-smoothstep(.04,.5,length(gl_PointCoord-.5))));
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`
      });
      spray=new Points(geo,mat);
      group.add(spray);
    }
  }
  if (data.ocean) {
    const ocean = data.ocean;
    const geo = new BufferGeometry();
    const positions: number[] = [], banks: number[] = [], indices: number[] = [];
    const extents = [-5, 1, 8, 24, 66, 131, 290, 600, 1140, 2110, 4100];
    for (const [row, point] of ocean.coast.entries()) for (const [col, offset] of extents.entries()) {
      positions.push(point.x + offset, floor + ocean.level, point.z);
      banks.push(Math.max(0, Math.min(1, offset / 104)));
      if (row && col) {
        const at = row * extents.length + col;
        indices.push(at, at-extents.length, at-1, at-extents.length, at-extents.length-1, at-1);
      }
    }
    geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
    geo.setAttribute('bank', new Float32BufferAttribute(banks, 1));
    geo.setIndex(indices);
    const sea = new ShaderMaterial({ ...shader, uniforms: UniformsUtils.clone(shader.uniforms), side: DoubleSide });
    sea.uniforms.uOcean.value = 1;
    sea.uniforms.color.value.setHex(0x15445d);
    materials.push(sea);
    waterMeshes.push(geo);
    group.add(new Mesh(geo, sea));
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
    if (reflectionTier >= 3 && !lake.ice) {
      mirror = new Reflector(geometry, { shader, textureWidth: reflectionTier === 5 ? 1024 : reflectionTier === 4 ? 768 : 384, textureHeight: reflectionTier === 5 ? 768 : 384, multisample: 0 });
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
    lakeMesh.material.uniforms.uIce.value = lake.ice ? 1 : 0;
    lakeMesh.rotation.x = -Math.PI / 2;
    lakeMesh.position.set(lake.x, floor + lake.level + .007, lake.z);
    lakeMesh.scale.set(lake.radiusX * 1.025, lake.radiusZ * 1.025, 1);
    materials.push(lakeMesh.material);
    group.add(lakeMesh);
  }
  for (const material of materials) {
    material.uniforms.uDetail.value = tier / 5;
    material.transparent = !material.uniforms.uIce.value;
    material.depthWrite = !material.transparent;
  }
  return { group, update(light: WaterLight, canReflect: boolean, waves: boolean) {
    time = light.time;
    if (spray) {
      spray.visible=waves;
      spray.material.uniforms.clock.value=time;
      spray.material.uniforms.light.value=light.daylight;
    }
    reflectionEnabled = canReflect;
    for (const { uniforms } of materials) {
      uniforms.uSun.value.copy(light.direction);
      uniforms.uSky.value.copy(light.sky);
      uniforms.uDay.value = light.daylight;
      uniforms.uTime.value = waves ? light.time : 0;
    }
  }, dispose() {
    waterMeshes.forEach(geometry => geometry.dispose());
    spray?.geometry.dispose();
    spray?.material.dispose();
    lakeMesh?.geometry.dispose();
    if (mirror) mirror.dispose();
    for (const material of materials) if (material !== mirror?.material) material.dispose();
  } };
}
