import { assetPath } from "./assets.js";
import type { SoundCue, SoundNote, SoundSettings } from "./config.js";
import type { EventKind, GameEvent } from "./world.js";

const eventCues = new Map<EventKind, SoundCue>([
  ["fight", "battle"], ["draw", "battle"], ["hatch", "hatch"], ["death", "death"]
]);

type MusicTrack = "music" | "jogressMusic";
type EvolutionTrack = "evolution" | "armorEvolution";
type Track = MusicTrack | EvolutionTrack;
const musicFadeIn = .8;
const musicFadeOut = .5;
const maxMusicGain = .25;

export class SoundEffects {
  private context?: AudioContext;
  private output?: GainNode;
  private musicOutput?: GainNode;
  private music?: { track: MusicTrack; source: AudioBufferSourceNode; timelineStart: number; stopAt?: number };
  private loopOffset = 0;
  private lastJogressStart = -1;
  private jogressRequested = false;
  private miracleMusic = false;
  private running = false;
  private musicVolume: number;
  private effectsVolume: number;
  private noise?: AudioBuffer;
  private resuming = false;
  private readonly pending = new Set<SoundCue>();
  private readonly lastPlayed = new Map<SoundCue, number>();
  private readonly clips = new Map<Track, AudioBuffer>();
  private readonly loadingClips = new Set<Track>();
  private evolution?: { source: AudioBufferSourceNode; level: GainNode; timelineStart: number };
  private voices = 0;

  constructor(private readonly config: SoundSettings,
    private readonly timing: { chargeSeconds: number; armorChargeSeconds: number; revealSeconds: number }, private lastEventId = 0,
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
    for (const track of ["evolution", "armorEvolution", "jogressMusic"] as const) {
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
      const response = await fetch(assetPath(this.config[track].clip));
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const clip = await context.decodeAudioData(await response.arrayBuffer());
      if (track === "music" && clip.duration < this.config.music.loopStart + this.config.music.loopSeconds) {
        throw new Error("背景音乐长度不足以覆盖循环区间");
      }
      const isMusic = track === "music" || track === "jogressMusic";
      if (!isMusic && clip.duration <= this.config[track].revealOffsetSeconds) throw new Error("音频缺少完成段");
      this.clips.set(track, clip);
      if (isMusic) this.syncMusic();
    } catch (error) {
      if (track === "jogressMusic") this.jogressRequested = false;
      console.warn(`音频加载失败 · ${this.config[track].clip}`, error);
    } finally {
      this.loadingClips.delete(track);
    }
  }

  setRunning(running: boolean) {
    this.running = running;
    this.syncMusic();
  }

  playJogressMusic(startsAt: number) {
    if (!this.context || !this.running || this.isHidden() || !this.musicVolume || startsAt <= this.lastJogressStart) return;
    this.lastJogressStart = startsAt;
    if (this.jogressRequested) return;
    this.jogressRequested = true;
    if (!this.clips.has("jogressMusic") && !this.loadingClips.has("jogressMusic")) {
      void this.loadClip(this.context, "jogressMusic");
    }
    this.syncMusic();
  }

  // Battle replay runs with the pasture paused. Keep its music independent of pasture ticks.
  setMiracleMusic(active: boolean) {
    if (this.miracleMusic === active) return;
    this.miracleMusic = active;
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
    const now = context.currentTime;
    const music = this.music;
    const silent = this.isHidden() || !this.musicVolume;
    if ((!this.running && !this.miracleMusic) || silent) {
      if (!music || (music.stopAt !== undefined && (!silent || music.stopAt <= now))) return;
      const seconds = silent ? 0 : musicFadeOut;
      this.fadeMusic(0, now, seconds);
      music.stopAt = now + seconds;
      music.source.stop(music.stopAt);
      return;
    }
    // Keep the loop playing while the one-shot is still decoding.
    if (this.miracleMusic && !this.clips.has("jogressMusic")) return;
    const track = this.miracleMusic || (this.jogressRequested && this.clips.has("jogressMusic")) ? "jogressMusic" : "music";
    const clip = this.clips.get(track);
    if (!clip) {
      if (!this.loadingClips.has("music")) void this.loadClip(context, "music");
      return;
    }
    // Keep the encoded padding outside the loop, including when resuming after a pause.
    const { loopStart, loopSeconds } = this.config.music;
    let start = now;
    let offset = track === "music" ? this.loopOffset : 0;
    if (music) {
      if (music.stopAt === undefined) {
        if (music.track === track) return;
        // Fade out the loop briefly, then give the chorus its full attack.
        start += .025;
        this.fadeMusic(0, now, start - now);
        music.source.stop(start);
      } else if (now < music.stopAt) {
        music.source.stop(now);
      }
      const elapsed = Math.max(0, Math.min(start, music.stopAt ?? start) - music.timelineStart);
      if (music.track === "music") this.loopOffset = elapsed % loopSeconds;
      if (track === "music") offset = this.loopOffset;
      else if (music.track === "jogressMusic") offset = elapsed;
    }
    const source = context.createBufferSource();
    source.buffer = clip;
    source.loop = track === "music";
    if (source.loop) {
      source.loopStart = loopStart;
      source.loopEnd = loopStart + loopSeconds;
    }
    source.connect(this.musicOutput);
    source.onended = () => {
      source.disconnect();
      const current = this.music;
      if (track !== "jogressMusic" || current?.source !== source) return;
      // A pause also fires ended. Keep the playhead unless the song actually finished.
      if (current.stopAt !== undefined && current.stopAt < current.timelineStart + clip.duration) return;
      this.music = undefined;
      this.miracleMusic = false;
      this.jogressRequested = false;
      this.musicOutput!.gain.setValueAtTime(0, context.currentTime);
      this.syncMusic();
    };
    if (start > now) this.musicOutput.gain.linearRampToValueAtTime(this.musicVolume * maxMusicGain, start + .012);
    else this.fadeMusic(this.musicVolume, now, track === "music" ? musicFadeIn : .02);
    source.start(start, source.loop ? loopStart + offset : offset);
    this.music = { track, source, timelineStart: start - offset };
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

  updateEvolution(progress?: number, revealProgress = 0, track: EvolutionTrack = "evolution") {
    const context = this.context;
    const output = this.output;
    if (!context || !output) return;
    const now = context.currentTime;
    const clip = this.clips.get(track);
    if (progress === undefined || !clip || revealProgress >= 1 || this.isHidden() || context.state !== "running" || this.effectsVolume === 0) {
      this.stopEvolution(now);
      return;
    }

    const { revealSeconds } = this.timing;
    const chargeSeconds = track === "armorEvolution" ? this.timing.armorChargeSeconds : this.timing.chargeSeconds;
    const elapsed = chargeSeconds * progress + revealSeconds * revealProgress;
    const timelineStart = now - elapsed;
    if (this.evolution && (this.evolution.source.buffer !== clip || Math.abs(this.evolution.timelineStart - timelineStart) > .15)) {
      this.stopEvolution(now);
    }
    if (!this.evolution) {
      const source = context.createBufferSource();
      const level = context.createGain();
      const firstLength = this.config[track].revealOffsetSeconds;
      const endingLength = clip.duration - firstLength;
      const offset = progress * firstLength + revealProgress * endingLength;
      source.buffer = clip;
      if (progress < 1) source.playbackRate.setValueAtTime(firstLength / chargeSeconds, now);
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

    // The armor clip has its own fades and stays silent during the reveal.
    const envelope = track === "armorEvolution" ? 1 : (.32 + .68 * progress) * (1 - revealProgress);
    const volume = this.config[track].gain * envelope;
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
