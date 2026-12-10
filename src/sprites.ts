import type { Form, Settings } from "./config.js";

interface Bounds { x: number; y: number; width: number; height: number }
interface SpriteFrame { source: Bounds; width: number; height: number }

export function visibleBounds({ data, width, height }: ImageData): Bounds {
  let left = width, top = height, right = -1, bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] === 0) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }
  return right < 0 ? { x: 0, y: 0, width, height }
    : { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

export function fitFrames(bounds: Bounds[], visibleSize: number): SpriteFrame[] {
  // Scale once per species so its animation frames keep their relative sizes.
  const scale = visibleSize / Math.max(...bounds.map(frame => Math.max(frame.width, frame.height)));
  return bounds.map(source => ({ source, width: source.width * scale, height: source.height * scale }));
}

export function spriteMirror(facing: number, source: "left" | "right") {
  return source === "left" ? -facing : facing;
}

export function drawFittedFrame(ctx: CanvasRenderingContext2D, image: HTMLImageElement, frame: SpriteFrame, x: number, y: number) {
  const { source, width, height } = frame;
  ctx.drawImage(image, source.x, source.y, source.width, source.height, x, y, width, height);
}

export class SpriteAssets {
  private readonly images = new Map<string, HTMLImageElement>();
  private readonly frameLayout = new Map<string, SpriteFrame[]>();
  private readonly measurements = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;

  constructor(private readonly presentation: Settings["presentation"]) {}

  image(path: string) {
    const existing = this.images.get(path);
    if (existing) return existing;
    const image = new Image();
    image.src = new URL(path, document.baseURI).href;
    this.images.set(path, image);
    return image;
  }

  preload(form: Form) {
    for (const path of form.frames) this.image(path);
  }

  fittedFrames(form: Form) {
    const size = this.presentation.spriteVisibleSizeByStage[form.stage];
    if (size === undefined) return;
    const existing = this.frameLayout.get(form.id);
    if (existing) return existing;
    const images = form.frames.map(path => this.image(path));
    if (images.some(image => !image.complete || image.naturalWidth === 0)) return;
    const ctx = this.measurements;
    const bounds = images.map(image => {
      const { naturalWidth: width, naturalHeight: height } = image;
      ctx.canvas.width = width;
      ctx.canvas.height = height;
      ctx.drawImage(image, 0, 0);
      return visibleBounds(ctx.getImageData(0, 0, width, height));
    });
    const frames = fitFrames(bounds, size);
    this.frameLayout.set(form.id, frames);
    return frames;
  }

  portrait(path: string, form?: Form, alt = "", sizing: "stage" | "icon" = "stage") {
    const index = form?.frames.indexOf(path) ?? -1;
    if (!form || index < 0 || this.presentation.spriteVisibleSizeByStage[form.stage] === undefined) {
      const image = document.createElement("img");
      image.src = path;
      image.alt = alt;
      image.loading = "lazy";
      image.className = "sprite-portrait";
      return image;
    }

    const canvas = document.createElement("canvas");
    const size = Math.ceil(this.presentation.spriteSize);
    canvas.width = canvas.height = size;
    canvas.className = "sprite-portrait";
    if (alt) {
      canvas.setAttribute("role", "img");
      canvas.setAttribute("aria-label", alt);
    } else canvas.setAttribute("aria-hidden", "true");

    const draw = () => {
      const fitted = this.fittedFrames(form)?.[index];
      if (!fitted) return;
      const frame = sizing === "icon" ? fitFrames([fitted.source], size)[0] : fitted;
      const ctx = canvas.getContext("2d")!;
      ctx.imageSmoothingEnabled = false;
      drawFittedFrame(ctx, this.image(path), frame, (size - frame.width) / 2, (size - frame.height) / 2);
    };
    for (const frame of form.frames) {
      const image = this.image(frame);
      if (!image.complete) image.addEventListener("load", draw, { once: true });
    }
    draw();
    return canvas;
  }
}
