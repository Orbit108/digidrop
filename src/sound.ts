import type { SoundCue, SoundNote, SoundSettings } from "./config.js";
import type { EventKind, GameEvent } from "./world.js";

const eventCues = new Map<EventKind, SoundCue>([
  ["fight", "battle"], ["draw", "battle"], ["hatch", "hatch"], ["death", "death"]
]);

type EvolutionTrack = "evolution" | "jogressAscent";
type Track = EvolutionTrack | "music";
interface AudioPhase { progress: number; seconds: number }
const musicFadeIn = .8;
const musicFadeOut = .5;
const maxMusicGain = .25;

export class SoundEffects {
  private context?: AudioContext;
  private output?: GainNode;
  private musicOutput?: GainNode;
  private music?: { source: AudioBufferSourceNode; timelineStart: number; stopAt?: number };
  private running = false;
  private musicVolume: number;
  private effectsVolume: number;
  private noise?: AudioBuffer;
  private resuming = false;
  private readonly pending = new Set<SoundCue>();
  private readonly lastPlayed = new Map<SoundCue, number>();
  private readonly clips = new Map<Track, AudioBuffer>();
  private readonly loadingClips = new Set<Track>();
  private evolution?: { track: EvolutionTrack; source: AudioBufferSourceNode; level: GainNode; timelineStart: number };
  private voices = 0;

  constructor(private readonly config: SoundSettings,
    private readonly timing: { chargeSeconds: number; revealSeconds: number }, private lastEventId = 0,
    private readonly isHidden = () => document.hidden) {
    this.musicVolume = config.music.volume;
    this.effectsVolume = config.volume;
  }

  unlock() {
    if (this.isHidden() || typeof AudioContext === "undefined") return;
    if (!this.context) {
      try {
        const context = new AudioContext();
        const output = context.createGain();
        output.gain.value = this.effectsVolume;
        output.connect(context.destination);
        const musicOutput = context.createGain();
        musicOutput.gain.value = 0;
        musicOutput.connect(context.destination);
        this.context = context;
        this.output = output;
        this.musicOutput = musicOutput;
      } catch {
        return;
      }
    }
    for (const track of ["evolution", "jogressAscent"] as const) {
      if (!this.clips.has(track) && !this.loadingClips.has(track)) void this.loadClip(this.context, track);
    }
    this.syncMusic();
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

  private async loadClip(context: AudioContext, track: Track) {
    this.loadingClips.add(track);
    try {
      const response = await fetch(this.config[track].clip);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const clip = await context.decodeAudioData(await response.arrayBuffer());
      if (track === "music" && clip.duration < this.config.music.loopStart + this.config.music.loopSeconds) {
        throw new Error("背景音乐长度不足以覆盖循环区间");
      }
      if (track === "evolution" && clip.duration <= this.config.evolution.revealOffsetSeconds) throw new Error("音频缺少完成段");
      this.clips.set(track, clip);
      if (track === "music") this.syncMusic();
    } catch (error) {
      console.warn(`音频加载失败 · ${this.config[track].clip}`, error);
    } finally {
      this.loadingClips.delete(track);
    }
  }

  setRunning(running: boolean) {
    this.running = running;
    this.syncMusic();
  }

  setVolumes(music: number, effects: number) {
    const adjustMusic = music !== this.musicVolume && music > 0 && this.music && this.music.stopAt === undefined;
    this.musicVolume = music;
    this.effectsVolume = effects;
    if (adjustMusic && this.context) this.fadeMusic(music, this.context.currentTime, .03);
    this.updateVisibility();
  }

  private fadeMusic(target: number, now: number, seconds: number) {
    const gain = this.musicOutput!.gain;
    const current = gain.value;
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(current, now);
    gain.linearRampToValueAtTime(target * maxMusicGain, now + seconds);
  }

  private syncMusic() {
    const context = this.context;
    if (!context || !this.musicOutput) return;
    const clip = this.clips.get("music");
    const now = context.currentTime;
    const music = this.music;
    const silent = this.isHidden() || !this.musicVolume;
    if (!this.running || silent) {
      if (!music || (music.stopAt !== undefined && (!silent || music.stopAt <= now))) return;
      const seconds = silent ? 0 : musicFadeOut;
      this.fadeMusic(0, now, seconds);
      music.stopAt = now + seconds;
      music.source.stop(music.stopAt);
      return;
    }
    if (!clip) {
      if (!this.loadingClips.has("music")) void this.loadClip(context, "music");
      return;
    }
    // Keep the encoded padding outside the loop, including when resuming after a pause.
    const { loopStart, loopSeconds } = this.config.music;
    let offset = 0;
    if (music) {
      if (music.stopAt === undefined) return;
      // A scheduled stop cannot be cancelled. Hand off at the same sample if resumed mid-fade.
      if (now < music.stopAt) music.source.stop(now);
      offset = (Math.min(now, music.stopAt) - music.timelineStart) % loopSeconds;
    }
    const source = context.createBufferSource();
    source.buffer = clip;
    source.loop = true;
    source.loopStart = loopStart;
    source.loopEnd = loopStart + loopSeconds;
    source.connect(this.musicOutput);
    source.onended = () => source.disconnect();
    this.fadeMusic(this.musicVolume, now, musicFadeIn);
    source.start(now, loopStart + offset);
    this.music = { source, timelineStart: now - offset };
  }

  private stopEvolution(now: number) {
    if (!this.evolution) return;
    const { source, level } = this.evolution;
    this.evolution = undefined;
    level.gain.setTargetAtTime(0, now, .004);
    source.stop(now + .02);
  }

  updateVisibility() {
    if (!this.context || !this.output || !this.musicOutput) return;
    if (this.isHidden()) this.pending.clear();
    this.output.gain.setValueAtTime(this.isHidden() ? 0 : this.effectsVolume, this.context.currentTime);
    this.syncMusic();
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
    const before = progress === undefined ? undefined : { progress, seconds: this.timing.chargeSeconds };
    const after = { progress: revealProgress, seconds: this.timing.revealSeconds };
    const volume = this.config.evolution.gain * (.32 + .68 * (progress ?? 0)) * (1 - revealProgress);
    this.syncEvolutionTrack("evolution", before, volume, after);
  }

  updateJogressAscent(rise: AudioPhase) {
    this.syncEvolutionTrack("jogressAscent", rise, this.config.jogressAscent.gain);
  }

  private syncEvolutionTrack(track: EvolutionTrack, before: AudioPhase | undefined, volume: number, after?: AudioPhase) {
    const context = this.context;
    const output = this.output;
    if (!context || !output) return;
    const now = context.currentTime;
    const clip = this.clips.get(track);
    if (!before || !clip || (after ?? before).progress >= 1 || this.isHidden() || context.state !== "running" || this.effectsVolume === 0) {
      this.stopEvolution(now);
      return;
    }

    const elapsed = before.seconds * before.progress + (after ? after.seconds * after.progress : 0);
    const timelineStart = now - elapsed;
    if (this.evolution && (this.evolution.track !== track || Math.abs(this.evolution.timelineStart - timelineStart) > .15)) {
      this.stopEvolution(now);
    }
    if (!this.evolution) {
      const source = context.createBufferSource();
      const level = context.createGain();
      const firstLength = after ? this.config.evolution.revealOffsetSeconds : clip.duration;
      let offset = before.progress * firstLength;
      source.buffer = clip;
      if (before.progress < 1) source.playbackRate.setValueAtTime(firstLength / before.seconds, now);
      if (after) {
        const endingLength = clip.duration - firstLength;
        source.playbackRate.setValueAtTime(endingLength / after.seconds, now + (1 - before.progress) * before.seconds);
        offset += after.progress * endingLength;
      }
      level.gain.value = 0;
      source.connect(level).connect(output);
      source.onended = () => {
        source.disconnect();
        level.disconnect();
      };
      source.start(now, offset);
      this.evolution = { track, source, level, timelineStart };
    }

    this.evolution.level.gain.setTargetAtTime(volume, now, .012);
  }

  play(cue: SoundCue) {
    const context = this.context;
    const output = this.output;
    if (!context || !output || this.isHidden() || this.effectsVolume === 0) return;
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
