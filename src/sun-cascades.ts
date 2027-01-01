import { DirectionalLight, Scene, ShaderChunk, Vector3 } from 'three';

// CarDrive has one sun and a non-shadow-casting rim. During two-map rendering
// split the solar radiance over the two overlapping light-space boxes.
export function sunCascades(scene: Scene, sun: DirectionalLight) {
  const hook = 'getDirectionalLightInfo( directionalLight, directLight );';
  const source = ShaderChunk.lights_fragment_begin;
  const available = source.includes(hook);
  if (available && !source.includes('CARDRIVE_CASCADES')) {
    ShaderChunk.lights_fragment_begin = source.replace(hook, hook + `
      // CARDRIVE_CASCADES
      #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS == 2
        #if UNROLLED_LOOP_INDEX == 0
          directLight.color *= 1.0-smoothstep(21.0,32.0,length(geometryPosition));
        #elif UNROLLED_LOOP_INDEX == 1
          directLight.color *= smoothstep(21.0,32.0,length(geometryPosition));
        #endif
      #endif
    `);
  }
  const far = new DirectionalLight();
  far.visible = false;
  far.castShadow = true;
  Object.assign(far.shadow.camera,{ left:-128,right:128,bottom:-128,top:128,far:490 });
  far.shadow.camera.updateProjectionMatrix();
  far.shadow.normalBias = .17;
  far.shadow.bias = -.00113;
  far.shadow.radius = 2;
  scene.add(far,far.target);
  function resize(light: DirectionalLight, pixels: number) {
    if (light.shadow.mapSize.x === pixels) return;
    light.shadow.map?.dispose();
    light.shadow.map = null;
    light.shadow.mapSize.set(pixels,pixels);
  }
  return (camera: Vector3, direction: Vector3, tier: number, enabled: boolean) => {
    sun.castShadow = enabled;
    far.visible = enabled && tier >= 3 && available;
    if (enabled) resize(sun, [512,512,768,1024,1536,2048][tier]);
    sun.target.position.set(0,0,0);
    if (enabled) sun.target.position.copy(camera).multiplyScalar(8).round().multiplyScalar(.125);
    sun.position.copy(direction).multiplyScalar(77).add(sun.target.position);
    if (!far.visible) return;
    resize(far, tier === 5 ? 2048 : 1024);
    far.target.position.copy(camera).multiplyScalar(4).round().multiplyScalar(.25);
    far.position.copy(direction).multiplyScalar(238).add(far.target.position);
    far.color.copy(sun.color);
    far.intensity = sun.intensity;
  };
}
