import { strict as assert } from "node:assert";
import { test } from "node:test";
import { fitFrames, spriteMirror, visibleBounds } from "../.build/js/sprites.js";

test("原图朝左时按水平移动方向决定是否镜像", () => {
  assert.equal(spriteMirror(-1, "left"), 1);
  assert.equal(spriteMirror(1, "left"), -1);
  assert.equal(spriteMirror(1, "right"), 1);
});

test("幼年期尺寸按可见像素计算，同一形态的两帧共用缩放比例", () => {
  function frame(width, height, x, y, visibleWidth, visibleHeight) {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let row = y; row < y + visibleHeight; row++) {
      for (let col = x; col < x + visibleWidth; col++) data[(row * width + col) * 4 + 3] = 255;
    }
    return visibleBounds({ data, width, height });
  }
  const chicomon = [frame(64, 56, 22, 36, 22, 20), frame(64, 56, 22, 37, 21, 19)];
  const punimon = [frame(32, 24, 2, 2, 28, 22), frame(32, 24, 2, 5, 28, 19)];
  const minomon = [frame(64, 56, 22, 32, 19, 23), frame(64, 56, 22, 32, 18, 24)];
  const [reference, secondFrame] = fitFrames(chicomon, 24);
  const [normalized] = fitFrames(punimon, 24);
  assert.deepEqual(reference.source, { x: 22, y: 36, width: 22, height: 20 });
  assert.equal(reference.width, normalized.width);
  assert.equal(secondFrame.width, 21 * (24 / 22));
  assert.ok(Math.abs(fitFrames(minomon, 29)[1].height - 29) < 1e-9);
});
