import { strict as assert } from "node:assert";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { SoundEffects } from "../dist/js/sound.js";

const { sound } = JSON.parse(await readFile(new URL("../public/data/game.json", import.meta.url), "utf8"));

function setup(t) {
  const sources = [];
  const gains = [];
  const audio = {
    currentTime: 0, state: "running", hidden: false,
    createGain() {
      const gain = {
        ramps: [],
        cancelScheduledValues(time) { this.ramps = this.ramps.filter(ramp => ramp.end < time); },
        setValueAtTime(value) { this.value = value; },
        linearRampToValueAtTime(target, end) {
          this.ramps.push({ from: this.value, target, end });
        }
      };
      gains.push(gain);
      return { gain, connect() {} };
    },
    createBufferSource() {
      const source = {
        connect() {}, disconnect() {},
        start(_, offset) { this.offset = offset; },
        stop(time) { this.stopAt = time; }
      };
      sources.push(source);
      return source;
    },
    async decodeAudioData() { return { duration: 19.68 }; }
  };
  globalThis.AudioContext = class { constructor() { return audio; } };
  t.after(() => { delete globalThis.AudioContext; });
  t.mock.method(globalThis, "fetch", async () => ({ ok: true, async arrayBuffer() {} }));
  const player = new SoundEffects(sound, { chargeSeconds: 3, revealSeconds: 1 }, 0, () => audio.hidden);
  player.setRunning(true);
  player.unlock();
  return { player, audio, sources, gains };
}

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
  assert.equal(sources[0].loopEnd, 19.4);
  assert.equal(sources[0].offset, .2);
  audio.currentTime = 23;
  player.setRunning(false);
  assert.equal(sources[0].stopAt, 23.5);
  audio.currentTime = 40;
  player.setRunning(true);
  assert.ok(Math.abs(sources[1].offset - 4.5) < 1e-9);
  audio.currentTime = 42;
  audio.hidden = true;
  player.updateVisibility();
  assert.equal(sources[1].stopAt, 42);
  audio.currentTime = 52;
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
