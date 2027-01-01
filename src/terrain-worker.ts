import { buildTerrain, type TerrainInput } from './terrain-field';

self.onmessage = (event: MessageEvent<TerrainInput>) => {
  const data = buildTerrain(event.data);
  self.postMessage(data, { transfer: [data.height.buffer, data.roadDistance.buffer] });
};
