import type { SoundCue, SoundNote, SoundSettings } from "./config.js";
import type { EventKind, GameEvent } from "./world.js";

const eventCues = new Map<EventKind, SoundCue>([
  ["fight", "battle"], ["draw", "battle"], ["hatch", "hatch"], ["death", "death"]
]);

export class SoundEffects {
  private context?: AudioContext;
  private output?: GainNode;
  private noise?: AudioBuffer;
  private resuming = false;
  private readonly pending = new Set<SoundCue>();
  private readonly lastPlayed = new Map<SoundCue, number>();
  private evolutionClip?: AudioBuffer;
  private loadingClip = false;
  private evolution?: { source: AudioBufferSourceNode; level: GainNode; timelineStart: number };
  private voices = 0;

  constructor(private readonly config: SoundSettings,
    private readonly timing: { chargeSeconds: number; revealSeconds: number }, private lastEventId = 0,
    private readonly isHidden = () => document.hidden) {}

  unlock() {
    if (this.isHidden() || typeof AudioContext === "undefined") return;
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
    if (!this.evolutionClip && !this.loadingClip) void this.loadEvolutionClip(this.context);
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

  private async loadEvolutionClip(context: AudioContext) {
    this.loadingClip = true;
    try {
      const response = await fetch(this.config.evolution.clip);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const clip = await context.decodeAudioData(await response.arrayBuffer());
      if (clip.duration <= this.config.evolution.revealOffsetSeconds) throw new Error("音频缺少完成段");
      this.evolutionClip = clip;
    } catch (error) {
      console.warn("进化音效加载失败", error);
    } finally {
      this.loadingClip = false;
    }
  }

  private stopEvolution(now: number) {
    if (!this.evolution) return;
    const { source, level } = this.evolution;
    this.evolution = undefined;
    level.gain.setTargetAtTime(0, now, .004);
    source.stop(now + .02);
  }

  updateVisibility() {
    if (!this.context || !this.output) return;
    if (this.isHidden()) this.pending.clear();
    this.output.gain.setValueAtTime(this.isHidden() ? 0 : this.config.volume, this.context.currentTime);
  }

  follow(events: readonly GameEvent[], silent = false) {
    for (const event of events) {
      if (event.id <= this.lastEventId) continue;
      this.lastEventId = event.id;
      const cue = eventCues.get(event.kind);
      if (!silent && cue) this.play(cue);
    }
  }

  updateEvolution(progress?: number, revealProgress = 0) {
    const context = this.context;
    const output = this.output;
    if (!context || !output) return;
    const now = context.currentTime;
    if (progress === undefined || revealProgress >= 1 || this.isHidden() || context.state !== "running" || this.config.volume === 0) {
      this.stopEvolution(now);
      return;
    }

    const clip = this.evolutionClip;
    if (!clip) return;
    const { chargeSeconds, revealSeconds } = this.timing;
    const elapsed = chargeSeconds * progress + revealSeconds * revealProgress;
    const timelineStart = now - elapsed;
    if (this.evolution && Math.abs(this.evolution.timelineStart - timelineStart) > .15) this.stopEvolution(now);
    if (!this.evolution) {
      const source = context.createBufferSource();
      const level = context.createGain();
      const revealOffset = this.config.evolution.revealOffsetSeconds;
      const endingLength = clip.duration - revealOffset;
      const offset = progress * revealOffset + revealProgress * endingLength;
      source.buffer = clip;
      if (progress < 1) source.playbackRate.setValueAtTime(revealOffset / chargeSeconds, now);
      source.playbackRate.setValueAtTime(endingLength / revealSeconds, now + (1 - progress) * chargeSeconds);
      level.gain.value = 0;
      source.connect(level).connect(output);
      source.onended = () => {
        source.disconnect();
        level.disconnect();
      };
      source.start(now, offset);
      this.evolution = { source, level, timelineStart };
    }

    const volume = this.config.evolution.gain * (.32 + .68 * progress) * (1 - revealProgress);
    this.evolution.level.gain.setTargetAtTime(volume, now, .012);
  }

  play(cue: SoundCue) {
    const context = this.context;
    const output = this.output;
    if (!context || !output || this.isHidden() || this.config.volume === 0) return;
    if (context.state !== "running") {
      if (this.resuming) this.pending.add(cue);
      return;
    }
    const { spacing, notes } = this.config.cues[cue];
    const now = context.currentTime;
    const cueBudget = this.config.maxVoices - 1;
    if (now - (this.lastPlayed.get(cue) ?? -Infinity) < spacing || this.voices + notes.length > cueBudget) return;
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
