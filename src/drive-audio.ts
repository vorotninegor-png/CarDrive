type DeviceAudio = Window & { webkitAudioContext?: typeof AudioContext };

export class DriveAudio {
  private context?: AudioContext;
  private master?: GainNode;
  private motion?: GainNode;
  private motor?: OscillatorNode;
  private inverter?: OscillatorNode;
  private filter?: BiquadFilterNode;
  private volume = .4;
  private audible = false;
  private lastUpdate = -Infinity;

  unlock() {
    if (!this.volume) return;
    try {
      if (!this.context) this.start();
      if (this.context && this.context.state !== 'running') void this.context.resume().catch(() => {});
    } catch {
      // A device without Web Audio can still play the game.
    }
  }

  private start() {
    const Context = window.AudioContext ?? (window as DeviceAudio).webkitAudioContext;
    if (!Context) return;

    const context = new Context();
    const motor = context.createOscillator();
    motor.type = 'sine';
    motor.frequency.value = 75;
    const inverter = context.createOscillator();
    inverter.type = 'triangle';
    inverter.frequency.value = 165;
    const overtone = context.createGain();
    overtone.gain.value = .21;
    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = .45;
    const motion = context.createGain();
    motion.gain.value = 0;
    const master = context.createGain();
    master.gain.value = this.volume;
    motor.connect(filter);
    inverter.connect(overtone).connect(filter);
    filter.connect(motion).connect(master).connect(context.destination);
    motor.start();
    inverter.start();
    this.context = context;
    this.motor = motor;
    this.inverter = inverter;
    this.filter = filter;
    this.motion = motion;
    this.master = master;
  }

  setVolume(volume: number) {
    this.volume = Math.min(1, Math.max(0, volume));
    if (this.context && this.master) this.master.gain.setTargetAtTime(this.volume, this.context.currentTime, .055);
  }

  update(speed: number, accelerating: boolean, driving: boolean, braking: boolean) {
    const { context, motion, motor, inverter, filter } = this;
    if (!context || !motion || !motor || !inverter || !filter) return;
    const load = accelerating && !braking;
    const active = driving && (load || speed > .25);
    if (!active) {
      this.quiet();
      return;
    }
    if (context.state !== 'running') return;

    const now = context.currentTime;
    if (this.audible && now - this.lastUpdate < .035) return;
    this.audible = true;
    this.lastUpdate = now;
    const base = 75 + speed * 4.9 + (load ? 7 : 0);
    motor.frequency.setTargetAtTime(base, now, .075);
    inverter.frequency.setTargetAtTime(base * 2.28 + (load ? 21 : 0), now, .06);
    filter.frequency.setTargetAtTime(440 + speed * 31 + (load ? 240 : 0), now, .075);
    const level = Math.min(1, speed / 35);
    motion.gain.setTargetAtTime((.025 + level * .035 + (load ? .05 : 0)) * (braking ? .55 : 1), now, .075);
  }

  quiet() {
    if (!this.audible || !this.context || !this.motion) return;
    this.audible = false;
    this.motion.gain.setTargetAtTime(0, this.context.currentTime, .05);
  }
}
