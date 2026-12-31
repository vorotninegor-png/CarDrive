import type { WorldSettings } from './world-layout';

export function worldAudio() {
  let context: AudioContext | undefined;
  let volume: GainNode | undefined;
  let filter: BiquadFilterNode | undefined;
  return {
    async unlock() {
      if (!context) {
        context = new AudioContext();
        const buffer = context.createBuffer(1, context.sampleRate * 4, context.sampleRate);
        const samples = buffer.getChannelData(0);
        let slow = 0;
        for (let i = 0; i < samples.length; i++) {
          slow = slow * .92 + (Math.random() * 2 - 1) * .08;
          samples[i] = slow;
        }
        const noise = context.createBufferSource();
        noise.buffer = buffer;
        noise.loop = true;
        filter = context.createBiquadFilter();
        filter.type = 'bandpass';
        filter.Q.value = .45;
        volume = context.createGain();
        volume.gain.value = 0;
        noise.connect(filter).connect(volume).connect(context.destination);
        noise.start();
      }
      await context.resume();
    },
    set(world: WorldSettings | undefined, audible: boolean) {
      if (!context || !volume || !filter) return;
      const crowd = world?.theme === 'circuit';
      const active = audible && world && (world.theme !== 'empty' || world.weather !== 'clear');
      volume.gain.setTargetAtTime(active ? crowd ? .14 : world.weather === 'rain' ? .19 : .08 : 0, context.currentTime, .14);
      filter.frequency.setTargetAtTime(crowd ? 530 : world?.weather === 'rain' ? 770 : 250, context.currentTime, .12);
    },
  };
}
