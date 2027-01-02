import { Mesh, PerspectiveCamera, Scene, Vector2, WebGLRenderer } from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { SSRPass } from 'three/addons/postprocessing/SSRPass.js';
import { SSAOPass } from 'three/addons/postprocessing/SSAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { AfterimagePass } from 'three/addons/postprocessing/AfterimagePass.js';
import { BokehPass } from 'three/addons/postprocessing/BokehPass.js';
import { FXAAShader } from 'three/addons/shaders/FXAAShader.js';
import { worldEffect, type WorldSettings } from './world-layout';

export function worldPost(renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera) {
  let composer: EffectComposer | undefined;
  let ao: SSAOPass | undefined;
  let bloom: UnrealBloomPass | undefined;
  let aa: ShaderPass | undefined;
  let trail: AfterimagePass | undefined;
  let bokeh: BokehPass | undefined;
  let reflection: SSRPass | undefined;
  const size = new Vector2();
  let width = 0, height = 0, resolution = 0;
  let signature: number[] = [];
  let input: RenderPass | undefined;
  let output: OutputPass | undefined;
  let recovery = 0;
  function render(world: WorldSettings, overview: boolean, frameTime: number, racing: boolean) {
    if (frameTime > .033) recovery = 72;
    else if (recovery > 0) recovery--;
    const canRender = !recovery && frameTime < .029;
    const orbitMotion = !racing && !overview && canRender;
    const enabled = [
      worldEffect(world, 'ao') && !overview && canRender,
      worldEffect(world, 'depthOfField') && !racing && !overview && canRender,
      worldEffect(world, 'bloom') && canRender,
      worldEffect(world, 'fxaa'),
      worldEffect(world, 'ssr') && !overview && canRender,
      worldEffect(world, 'motionBlur') && orbitMotion,
    ];
    if (!enabled.some(Boolean)) return false;
    if (!composer) composer = new EffectComposer(renderer);
    const pipeline = composer;
    const newSignature = enabled.map(Number);
    if (newSignature.some((value, i) => value !== signature[i])) {
      signature = newSignature;
      // Reusing passes keeps targets stable when the automatic frame budget toggles.
      pipeline.passes.length = 0;
      input ??= new RenderPass(scene, camera);
      pipeline.addPass(input);
      if (enabled[0]) {
        if (!ao) {
          ao = new SSAOPass(scene, camera, 320, 180, 16);
          ao.kernelRadius = 2.4;
          ao.minDistance = .001;
          ao.maxDistance = .075;
        }
        if (!enabled[4]) pipeline.addPass(ao);
      }
      if (enabled[1]) {
        if (!bokeh) bokeh = new BokehPass(scene, camera, { focus: 22, aperture: .00035, maxblur: .006 });
        pipeline.addPass(bokeh);
      }
      if (enabled[4]) {
        if (!reflection) {
          reflection = new SSRPass({ renderer, scene, camera, width: 512, height: 288, selects: [], groundReflector: null });
          reflection.opacity = .31;
          reflection.maxDistance = 32;
          reflection.thickness = .20;
        }
        pipeline.insertPass(reflection, 1);
      }
      if (enabled[2]) {
        if (!bloom) bloom = new UnrealBloomPass(new Vector2(640, 360), .24, .26, 1.26);
        pipeline.addPass(bloom);
      }
      if (enabled[5]) {
        trail ??= new AfterimagePass(.82);
        pipeline.addPass(trail);
      }
      output ??= new OutputPass();
      pipeline.addPass(output);
      if (enabled[3]) {
        if (!aa) aa = new ShaderPass(FXAAShader);
        pipeline.addPass(aa);
      }
    }
    const ratio = renderer.getPixelRatio();
    renderer.getSize(size);
    if (width !== size.x || height !== size.y || resolution !== ratio) {
      width = size.x; height = size.y; resolution = ratio;
      composer.setPixelRatio(ratio);
      composer.setSize(width, height);
    }
    if (reflection?.selects && enabled[4]) {
      const selection = reflection.selects;
      selection.length = 0;
      scene.traverseVisible(object => {
        if (object instanceof Mesh && (object.userData.reflective && !racing || (object.userData.segment && world.weather === 'rain'))) selection.push(object);
      });
    }
    if (aa) aa.uniforms.resolution.value.set(1 / (width * ratio), 1 / (height * ratio));
    composer.render(Math.min(.05, frameTime));
    return true;
  }
  return { render };
}
