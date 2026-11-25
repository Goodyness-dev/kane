import type { Action } from "./world.ts";

type Note = { hz: number; delay: number; duration: number; volume: number; shape: OscillatorType };

const cues: Partial<Record<Action, Note[]>> = {
  departure: [
    { hz: 330, delay: 0, duration: .25, volume: .16, shape: "triangle" },
    { hz: 105, delay: .38, duration: 1.08, volume: .12, shape: "sawtooth" },
  ],
  bell: [
    { hz: 720, delay: 0, duration: .43, volume: .18, shape: "sine" },
    { hz: 1087, delay: 0, duration: .22, volume: .08, shape: "triangle" },
    { hz: 140, delay: .55, duration: .3, volume: .09, shape: "triangle" },
  ],
  lift: [{ hz: 135, delay: 0, duration: .2, volume: .13, shape: "triangle" }],
  amend: [{ hz: 100, delay: 0, duration: .15, volume: .13, shape: "square" }],
  reroute: [0, .18, .4].map((delay, index) => ({
    hz: 430 - index * 95, delay, duration: .055, volume: .13, shape: "square",
  })),
  broadcast: [0, .9].map(delay => ({
    hz: 78, delay, duration: .77, volume: .2, shape: "triangle",
  })),
};

export function createHarborAudio() {
  let context: AudioContext | undefined;
  let output: GainNode | undefined;
  let harborBed: GainNode | undefined;
  let enabled = true;
  let stranded = false;

  function unlock() {
    if (!enabled || typeof AudioContext === "undefined") return;
    if (!context) {
      context = new AudioContext();
      output = context.createGain();
      output.gain.value = .55;
      output.connect(context.destination);
      harborBed = context.createGain();
      harborBed.gain.value = stranded ? .008 : .065;
      harborBed.connect(output);
      const noise = context.createBuffer(1, 2 * context.sampleRate, context.sampleRate);
      const samples = noise.getChannelData(0);
      let previous = 0;
      for (let index = 0; index < samples.length; index++) {
        previous = (previous + (Math.random() * 2 - 1) * .024) / 1.024;
        samples[index] = previous * 3.4;
      }
      const rain = context.createBufferSource();
      rain.buffer = noise;
      rain.loop = true;
      const filter = context.createBiquadFilter();
      filter.frequency.value = 720;
      rain.connect(filter).connect(harborBed);
      rain.start();
    }
    if (context.state === "suspended") void context.resume().catch(() => {});
  }

  return {
    unlock,
    setEnabled(value: boolean) {
      enabled = value;
      if (context && output) output.gain.setTargetAtTime(value ? .55 : 0, context.currentTime, .025);
      if (enabled) unlock();
    },
    setStranded(value: boolean) {
      if (stranded === value) return;
      stranded = value;
      if (context && harborBed) harborBed.gain.setTargetAtTime(value ? .008 : .065, context.currentTime, .55);
    },
    play(action: Action, pan = 0) {
      if (!enabled || !context || !output) return;
      const bus = context.createStereoPanner();
      bus.pan.value = Math.max(-.85, Math.min(.85, pan));
      bus.connect(output);
      const score = cues[action] ?? [];
      if (!score.length) { bus.disconnect(); return; }
      let remaining = score.length;
      for (const note of score) {
        const start = context.currentTime + note.delay;
        const envelope = context.createGain();
        const source = context.createOscillator();
        source.type = note.shape;
        source.frequency.value = note.hz;
        envelope.gain.setValueAtTime(.0001, start);
        envelope.gain.exponentialRampToValueAtTime(note.volume, start + .018);
        envelope.gain.exponentialRampToValueAtTime(.0001, start + note.duration);
        source.connect(envelope).connect(bus);
        source.onended = () => { source.disconnect(); envelope.disconnect(); if (--remaining === 0) bus.disconnect(); };
        source.start(start);
        source.stop(start + note.duration + .01);
      }
    },
  };
}
