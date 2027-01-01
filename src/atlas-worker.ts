import { landscapePixels } from './landscape-textures';
self.onmessage = () => {
  const maps = landscapePixels();
  self.postMessage(maps,{transfer:[maps.albedo.buffer,maps.normal.buffer]});
};
