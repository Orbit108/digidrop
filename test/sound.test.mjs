import { strict as assert } from "node:assert";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { SoundEffects } from "../.build/js/sound.js";

const { sound } = JSON.parse(await readFile(new URL("../public/data/game.json", import.meta.url), "utf8"));

function setup(t, fetchClip = async clip => ({ ok: true, async arrayBuffer() { return clip; } })) {
  const sources = [];
  const gains = [];
  const audio = {
    currentTime: 0, state: "running", hidden: false,
    createGain() {
      const gain = {
        ramps: [],
        cancelScheduledValues(time) { this.ramps = this.ramps.filter(ramp => ramp.end < time); },
        setValueAtTime(value) { this.value = value; },
        setTargetAtTime(value) { this.value = value; },
        linearRampToValueAtTime(target, end) {
          this.ramps.push({ from: this.value, target, end });
        }
      };
      gains.push(gain);
      return { gain, connect() {}, disconnect() {} };
    },
    createBufferSource() {
      const source = {
        playbackRate: { setValueAtTime() {} },
        connect(output) { this.output = output; return output; }, disconnect() {},
        start(time, offset) { this.startAt = time; this.offset = offset; },
        stop(time) { this.stopAt = time; }
      };
      sources.push(source);
      return source;
    },
    async decodeAudioData(clip) {
      const duration = clip === sound.jogressMusic.clip ? 35.585 : clip === sound.evolution.clip ? 4
        : clip === sound.armorEvolution.clip ? 6.4 : 43.68;
      return { clip, duration };
    }
  };
  globalThis.AudioContext = class { constructor() { return audio; } };
  t.after(() => { delete globalThis.AudioContext; });
  t.mock.method(globalThis, "fetch", fetchClip);
  const player = new SoundEffects(sound, { chargeSeconds: 3, armorChargeSeconds: 5.4, revealSeconds: 1 }, 0, () => audio.hidden);
  player.setRunning(true);
  player.unlock();
  return { player, audio, sources, gains };
}

test("装甲升起、包裹和亮相连续播放一次，不切换音乐，暂停后按进度续播", async t => {
  const { player, audio, sources } = setup(t);
  await setImmediate();
  const armor = (progress, reveal = 0) => player.updateEvolution(progress, reveal, "armorEvolution");
  armor(0);
  const [music, effect] = sources;
  assert.equal(effect.buffer.clip, sound.armorEvolution.clip);
  assert.equal(effect.offset, 0);
  assert.equal(effect.output.gain.value, sound.armorEvolution.gain);
  audio.currentTime = 2.4;
  armor(2.4 / 5.4);
  audio.currentTime = 5.4;
  armor(1);
  assert.equal(sources.length, 2);
  assert.equal(music.stopAt, undefined);
  player.updateEvolution();
  assert.ok(effect.stopAt > audio.currentTime);
  audio.currentTime = 12;
  armor(1, .25);
  assert.equal(sources[2].buffer.clip, sound.armorEvolution.clip);
  assert.equal(sources[2].offset, 5.65);
  armor(1, 1);
  assert.ok(sources[2].stopAt > audio.currentTime);
});

test("同一时刻开始的进化切换声部时不串音，后台返回后从装甲包裹处接续", async t => {
  const { player, audio, sources } = setup(t);
  await setImmediate();
  player.updateEvolution(0);
  player.updateEvolution(0, 0, "armorEvolution");
  assert.ok(sources[1].stopAt > 0);
  assert.equal(sources[2].buffer.clip, sound.armorEvolution.clip);
  audio.hidden = true;
  player.updateEvolution(.1, 0, "armorEvolution");
  assert.ok(sources[2].stopAt > 0);
  audio.hidden = false;
  audio.currentTime = 2.4;
  player.updateEvolution(2.4 / 5.4, 0, "armorEvolution");
  assert.equal(sources[3].offset, 2.4);
});

test("奇迹觉醒在牧场暂停时只播放一次联展曲，退出后恢复牧场曲进度", async t => {
  const { player, audio, sources } = setup(t);
  await setImmediate();
  audio.currentTime = 3;
  player.setRunning(false);
  audio.currentTime = 10;
  player.setMiracleMusic(true);
  player.setMiracleMusic(true);
  assert.equal(sources.length, 2);
  const song = sources[1];
  assert.equal(song.buffer.clip, sound.jogressMusic.clip);
  assert.equal(song.offset, 0);
  assert.equal(song.loop, false);
  audio.currentTime = 15;
  player.setMiracleMusic(false);
  assert.equal(song.stopAt, 15.5);
  audio.currentTime = 16;
  song.onended();
  assert.equal(sources.length, 2);
  player.setRunning(true);
  assert.equal(sources[2].buffer.clip, sound.music.clip);
  assert.equal(sources[2].offset, 3.5 + sound.music.loopStart);
  player.playJogressMusic(1);
  assert.equal(sources[3].buffer.clip, sound.jogressMusic.clip);
});

test("加载时暂停不会误播，循环后暂停和恢复保留曲目位置", async t => {
  const { player, audio, sources } = setup(t);
  player.setRunning(false);
  await setImmediate();
  assert.equal(sources.length, 0);
  player.setRunning(true);
  player.unlock();
  assert.equal(sources.length, 1);
  assert.equal(sources[0].loop, true);
  assert.equal(sources[0].loopStart, .2);
  assert.ok(Math.abs(sources[0].loopEnd - 43.4) < 1e-9);
  assert.equal(sources[0].offset, .2);
  audio.currentTime = sound.music.loopSeconds + 3.8;
  player.setRunning(false);
  assert.equal(sources[0].stopAt, audio.currentTime + .5);
  audio.currentTime += 10;
  player.setRunning(true);
  assert.ok(Math.abs(sources[1].offset - 4.5) < 1e-9);
  audio.currentTime += 2;
  audio.hidden = true;
  player.updateVisibility();
  assert.equal(sources[1].stopAt, audio.currentTime);
  audio.currentTime += 10;
  audio.hidden = false;
  player.updateVisibility();
  assert.ok(Math.abs(sources[2].offset - 6.5) < 1e-9);
});

test("音乐淡入淡出，淡出中继续沿用当前音量和进度，不重叠播放", async t => {
  const { player, audio, sources, gains } = setup(t);
  await setImmediate();
  const gain = gains[1];
  const level = sound.music.volume * .25;
  assert.deepEqual(gain.ramps, [{ from: 0, target: level, end: .8 }]);
  audio.currentTime = 1;
  gain.value = level;
  player.setRunning(false);
  assert.deepEqual(gain.ramps.at(-1), { from: level, target: 0, end: 1.5 });
  audio.currentTime = 1.25;
  gain.value = level / 2;
  player.unlock();
  assert.equal(sources[0].stopAt, 1.5);
  player.setRunning(true);
  assert.equal(sources[0].stopAt, 1.25);
  assert.equal(sources[1].offset, 1.45);
  assert.equal(gain.ramps.length, 2);
  assert.deepEqual(gain.ramps.at(-1), { from: level / 2, target: level, end: 2.05 });
});

test("背景音乐默认 100% 对应 0.25 增益，暂停恢复后仍按比例输出，音效不缩放", async t => {
  const { player, audio, gains } = setup(t);
  await setImmediate();
  assert.equal(sound.music.volume, 1);
  assert.equal(gains[1].ramps.at(-1).target, .25);
  player.setVolumes(1, 1);
  assert.equal(gains[0].value, 1);
  player.setRunning(false);
  player.setVolumes(.5, 1);
  audio.currentTime = 1;
  player.setRunning(true);
  assert.equal(gains[1].ramps.at(-1).target, .125);
});

test("音乐和音效音量独立，暂停时取消静音不会触发播放", async t => {
  const { player, sources, gains } = setup(t);
  await setImmediate();
  player.setVolumes(.4, 0);
  assert.equal(gains[0].value, 0);
  assert.equal(gains[1].ramps.at(-1).target, .1);
  assert.equal(sources.length, 1);
  player.setVolumes(0, .6);
  assert.equal(gains[0].value, .6);
  assert.equal(gains[1].ramps.at(-1).target, 0);
  assert.equal(sources[0].stopAt, 0);
  player.setRunning(false);
  player.setVolumes(.5, .6);
  assert.equal(sources.length, 1);
});

test("联展只切歌一次，进化音效照常播放，曲终从原循环位置接续", async t => {
  const { player, audio, sources, gains } = setup(t);
  await setImmediate();
  assert.deepEqual(fetch.mock.calls.map(call => call.arguments[0]).sort(),
    [sound.music.clip, sound.evolution.clip, sound.armorEvolution.clip, "audio/beat-hit-retro.mp3"].sort());
  audio.currentTime = 23;
  player.playJogressMusic(690);
  player.playJogressMusic(690);
  const [normal, song] = sources;
  assert.equal(sources.length, 2);
  assert.equal(song.buffer.clip, sound.jogressMusic.clip);
  assert.equal(song.loop, false);
  assert.equal(song.offset, 0);
  assert.equal(song.startAt, normal.stopAt);
  assert.equal(song.output.gain, gains[1]);
  normal.onended();
  audio.currentTime = 25.25;
  player.updateEvolution(.75);
  const effect = sources[2];
  assert.equal(effect.buffer.clip, sound.evolution.clip);
  assert.notEqual(effect.output, song.output);
  audio.currentTime = 26;
  player.updateEvolution(1);
  audio.currentTime = 27;
  player.updateEvolution();
  player.playJogressMusic(810);
  assert.equal(sources.length, 3);
  assert.equal(song.stopAt, undefined);
  audio.currentTime = song.startAt + song.buffer.duration;
  song.onended();
  const resumed = sources[3];
  assert.equal(resumed.buffer.clip, sound.music.clip);
  assert.equal(resumed.loop, true);
  assert.ok(Math.abs(resumed.offset - (sound.music.loopStart + normal.stopAt)) < 1e-9);
  player.playJogressMusic(810);
  assert.equal(sources.length, 4);
  player.playJogressMusic(1800);
  assert.equal(sources[4].buffer.clip, sound.jogressMusic.clip);
});

test("联展音乐独立于音效，切后台、静音和暂停后的旧结束回调不会提前切回", async t => {
  const { player, audio, sources, gains } = setup(t);
  await setImmediate();
  player.setVolumes(.5, 0);
  player.playJogressMusic(10);
  const song = sources[1];
  assert.equal(gains[1].ramps.at(-1).target, .125);
  audio.currentTime = song.startAt + 21;
  audio.hidden = true;
  player.updateVisibility();
  song.onended();
  audio.currentTime += 10;
  audio.hidden = false;
  player.updateVisibility();
  assert.equal(sources[2].offset, 21);
  player.setVolumes(0, 1);
  audio.currentTime += 1;
  player.setVolumes(1, 1);
  sources[2].onended();
  assert.equal(sources[3].offset, 21);
  player.setRunning(false);
  audio.currentTime += 2;
  sources[3].onended();
  assert.equal(sources.length, 4);
  player.setRunning(true);
  assert.equal(sources[4].buffer.clip, sound.jogressMusic.clip);
  assert.equal(sources[4].offset, 21.5);
  audio.currentTime += song.buffer.duration - 21.5;
  sources[4].onended();
  assert.equal(sources[5].buffer.clip, sound.music.clip);
});

test("联展曲加载中保留日常音乐，失败后下一次联展可重试", async t => {
  const pending = Promise.withResolvers();
  let attempts = 0;
  t.mock.method(console, "warn", () => {});
  const { player, sources } = setup(t, async clip => {
    if (clip === sound.jogressMusic.clip && ++attempts === 1) return pending.promise;
    return { ok: true, async arrayBuffer() { return clip; } };
  });
  await setImmediate();
  player.playJogressMusic(10);
  assert.equal(sources[0].stopAt, undefined);
  pending.resolve({ ok: false, status: 404 });
  await setImmediate();
  player.playJogressMusic(10);
  assert.equal(sources[0].stopAt, undefined);
  assert.equal(attempts, 1);
  player.playJogressMusic(110);
  await setImmediate();
  assert.equal(sources[1].buffer.clip, sound.jogressMusic.clip);
});
