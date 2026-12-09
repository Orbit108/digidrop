import type { SoundCue, SoundNote, SoundSettings } from "./config.js";
import type { EventKind, GameEvent } from "./world.js";

const eventCues = new Map<EventKind, SoundCue>([
  ["fight", "battle"], ["draw", "battle"], ["hatch", "hatch"], ["death", "death"],
  ["evolved", "evolved"]
]);

export class SoundEffects {
  private context?: AudioContext;
  private output?: GainNode;
  private noise?: AudioBuffer;
  private resuming = false;
  private readonly pending = new Set<SoundCue>();
  private readonly lastPlayed = new Map<SoundCue, number>();
  private readonly evolutionVoices: { oscillator: OscillatorNode; envelope: GainNode }[] = [];
  private voices = 0;

  constructor(private readonly config: SoundSettings, private lastEventId = 0) {}

  unlock() {
    if (document.hidden || typeof AudioContext === "undefined") return;
    if (!this.context) {
      try {
        const context = new AudioContext();
        const output = context.createGain();
        output.gain.value = this.config.volume;
        output.connect(context.destination);
        this.context = context;
        this.output = output;
      } catch {
        return;
      }
    }
    if (this.context.state === "running" || this.resuming) return;
    this.resuming = true;
    void this.context.resume().then(() => {
      for (const cue of this.pending) this.play(cue);
    }).catch(() => {
      // A later user gesture can unlock audio if the browser still blocks it.
    }).finally(() => {
      this.resuming = false;
      this.pending.clear();
    });
  }

  updateVisibility() {
    if (!this.context || !this.output) return;
    if (document.hidden) this.pending.clear();
    this.output.gain.setValueAtTime(document.hidden ? 0 : this.config.volume, this.context.currentTime);
  }

  follow(events: readonly GameEvent[], silent = false) {
    for (const event of events) {
      if (event.id <= this.lastEventId) continue;
      this.lastEventId = event.id;
      const cue = eventCues.get(event.kind);
      if (!silent && cue) this.play(cue);
    }
  }

  updateEvolution(progress?: number) {
    const context = this.context;
    const output = this.output;
    if (!context || !output) return;
    const now = context.currentTime;
    if (progress === undefined || document.hidden || context.state !== "running" || this.config.volume === 0) {
      if (!this.evolutionVoices.length) return;
      for (const { oscillator, envelope } of this.evolutionVoices.splice(0)) {
        envelope.gain.setTargetAtTime(0, now, .01);
        oscillator.stop(now + .035);
      }
      return;
    }

    const { lowPoint, pulses, pulseDepth, fadeIn, fadeOut, tones } = this.config.evolution;
    if (!this.evolutionVoices.length && this.voices + tones.length > this.config.maxVoices) return;
    const falling = progress <= lowPoint;
    const leg = falling ? progress / lowPoint : (progress - lowPoint) / (1 - lowPoint);
    const pulse = 1 - pulseDepth * (1 + Math.cos(progress * pulses * 2 * Math.PI)) / 2;
    const level = pulse * Math.min(1, progress / fadeIn, (1 - progress) / fadeOut);
    for (const [index, tone] of tones.entries()) {
      const start = falling ? tone.from : tone.low;
      const end = falling ? tone.low : tone.to;
      const frequency = start * (end / start) ** leg;
      let voice = this.evolutionVoices[index];
      if (!voice) {
        const oscillator = context.createOscillator();
        const envelope = context.createGain();
        oscillator.type = tone.wave;
        oscillator.frequency.value = frequency;
        envelope.gain.value = 0;
        oscillator.connect(envelope).connect(output);
        this.voices++;
        oscillator.onended = () => {
          oscillator.disconnect();
          envelope.disconnect();
          this.voices--;
        };
        oscillator.start(now);
        voice = { oscillator, envelope };
        this.evolutionVoices.push(voice);
      }
      voice.oscillator.frequency.setTargetAtTime(frequency, now, .03);
      voice.envelope.gain.setTargetAtTime(tone.gain * level, now, .025);
    }
  }

  play(cue: SoundCue) {
    const context = this.context;
    const output = this.output;
    if (!context || !output || document.hidden || this.config.volume === 0) return;
    if (context.state !== "running") {
      if (this.resuming) this.pending.add(cue);
      return;
    }
    const { spacing, notes } = this.config.cues[cue];
    const now = context.currentTime;
    if (now - (this.lastPlayed.get(cue) ?? -Infinity) < spacing || this.voices + notes.length > this.config.maxVoices) return;
    this.lastPlayed.set(cue, now);
    for (const note of notes) this.schedule(context, output, now, note);
  }

  private schedule(context: AudioContext, output: GainNode, time: number, note: SoundNote) {
    const start = time + (note.offset ?? 0);
    const end = start + note.seconds;
    const envelope = context.createGain();
    envelope.gain.setValueAtTime(0, start);
    envelope.gain.linearRampToValueAtTime(note.gain, start + Math.min(note.attack ?? .008, note.seconds / 4));
    envelope.gain.exponentialRampToValueAtTime(.0001, end);
    envelope.connect(output);

    let source: AudioScheduledSourceNode;
    let filter: BiquadFilterNode | undefined;
    if (note.wave === "noise") {
      const buffer = context.createBufferSource();
      buffer.buffer = this.noise ??= this.createNoise(context);
      buffer.loop = true;
      filter = context.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.setValueAtTime(note.from, start);
      filter.frequency.exponentialRampToValueAtTime(note.to, end);
      buffer.connect(filter).connect(envelope);
      source = buffer;
    } else {
      const oscillator = context.createOscillator();
      oscillator.type = note.wave;
      oscillator.frequency.setValueAtTime(note.from, start);
      oscillator.frequency.exponentialRampToValueAtTime(note.to, end);
      oscillator.connect(envelope);
      source = oscillator;
    }

    this.voices++;
    source.onended = () => {
      source.disconnect();
      filter?.disconnect();
      envelope.disconnect();
      this.voices--;
    };
    source.start(start);
    source.stop(end);
  }

  private createNoise(context: AudioContext) {
    const buffer = context.createBuffer(1, context.sampleRate, context.sampleRate);
    const samples = buffer.getChannelData(0);
    for (let index = 0; index < samples.length; index++) samples[index] = Math.random() * 2 - 1;
    return buffer;
  }
}
