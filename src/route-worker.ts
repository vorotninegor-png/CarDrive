import { planTracks } from './generator';
import type { RouteOptions } from './route-options';
import type { Kind, Layout } from './track';
import type { WorldSettings } from './world-layout';

export interface Request {
  count: number;
  level: number;
  lanes: number;
  magnet: number;
  seed: number;
  selection: Kind[];
  world: WorldSettings;
  options: RouteOptions;
}

export type Reply = { attempt: number } | { layout: Layout } | { error: string };

self.onmessage = ({ data }: MessageEvent<Request>) => {
  const { count, level, lanes, magnet, seed, selection, world, options } = data;
  const send = (message: Reply) => self.postMessage(message);
  try {
    const search = planTracks(count, level, lanes, magnet, seed, selection, false, world, 'auto', options);
    let result = search.next();
    while (!result.done) {
      send({ attempt: result.value });
      result = search.next();
    }
    send({ layout: result.value.layout });
  } catch (error) {
    send({ error: error instanceof Error ? error.message : String(error) });
  }
};
