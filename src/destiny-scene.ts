import { armorAtlasPath, icon } from "./armor-effects.js";
import { drawBossAura } from "./arena-view.js";
import type { Form } from "./config.js";
import type { Destiny, Pair } from "./destiny.js";
import { spriteMirror, type SpriteAssets } from "./sprites.js";

type Context = CanvasRenderingContext2D;
const tau = Math.PI * 2;
const clamp = (v: number) => Math.min(1, Math.max(0, v));

function glow(ctx: Context, x: number, y: number, radius: number, color: string) {
  const g = ctx.createRadialGradient(x,y,0,x,y,radius);
  g.addColorStop(0, color);
  g.addColorStop(1, color.slice(0,7) + "00");
  ctx.fillStyle = g;
  ctx.fillRect(x-radius, y-radius, radius*2, radius*2);
}

function sigil(ctx: Context, x: number, y: number, r: number, t: number, color: string) {
  ctx.save();
  ctx.translate(x,y);
  ctx.rotate(t * .17);
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  for (const k of [.71, .91, 1]) {
    ctx.beginPath();
    ctx.arc(0,0,r*k,0,tau);
    ctx.stroke();
  }
  for (let i = 0; i < 48; i++) {
    ctx.rotate(tau/48);
    ctx.fillStyle = color;
    ctx.fillRect(-1, r*.92, 2, i%4 ? 3 : 8);
    if (i%6 === 0) {
      ctx.beginPath();
      ctx.moveTo(-8,r*.77); ctx.lineTo(0,r*.86); ctx.lineTo(8,r*.77);
      ctx.stroke();
    }
  }
  ctx.restore();
}

// Bake the distant skyline and perspective grid once for each lighting state.
const skies = new Map<boolean, HTMLCanvasElement>();
function sky(finale: boolean) {
  const cached = skies.get(finale);
  if (cached) return cached;
  const layer = document.createElement("canvas");
  layer.width = 960;
  layer.height = 432;
  const ctx = layer.getContext("2d")!;
  ctx.scale(2,2);
  const sky = ctx.createLinearGradient(0,0,0,216);
  sky.addColorStop(0,"#14112e");
  sky.addColorStop(.4,finale ? "#58225f" : "#322263");
  sky.addColorStop(.69,finale ? "#e98091" : "#9161cf");
  sky.addColorStop(.72,"#392561");
  sky.addColorStop(1,"#14112e");
  ctx.fillStyle = sky;
  ctx.fillRect(0,0,480,216);
  glow(ctx,240,123,133,finale ? "#ffbc9080" : "#d796ff8c");
  // Stepped silhouettes and light strips on either side of the gate.
  for (let j = 0; j < 2; j++) {
    const width = j ? 12 : 7;
    for (let x = 0; x < 480; x += width) {
      const edge = Math.abs(x-240) / 240;
      const h = Math.floor((.35 + edge) * (9 + (x*47+13) % (j ? 29 : 37)));
      ctx.fillStyle = j ? "#251b50" : "#553586";
      ctx.fillRect(x,155-h,width,h);
      ctx.fillStyle = j ? "#443172" : "#7551b2";
      ctx.fillRect(x,155-h,3,h);
      if (j && h > 15) {
        ctx.fillStyle = "#ba86ffb0";
        ctx.fillRect(x+4,159-h,1,4);
        ctx.fillRect(x+4,165-h,1,2);
      }
    }
  }
  ctx.strokeStyle = "#b792ff3b";
  ctx.lineWidth = .8;
  ctx.beginPath();
  for (let i = -14; i <= 14; i++) {
    ctx.moveTo(240+i*18,155);
    ctx.lineTo(240+i*64,216);
  }
  for (const y of [155,158,163,171,182,199]) {
    ctx.moveTo(0,y); ctx.lineTo(480,y);
  }
  ctx.stroke();
  const mist = ctx.createLinearGradient(0,184,0,216);
  mist.addColorStop(0,"#14112e00");
  mist.addColorStop(1,"#14112e");
  ctx.fillStyle = mist;
  ctx.fillRect(0,184,480,32);
  skies.set(finale, layer);
  return layer;
}

function platform(ctx: Context, x: number, t: number, color: string) {
  ctx.save();
  ctx.translate(x,191);
  ctx.scale(1,.19);
  ctx.fillStyle = "#1e1844";
  ctx.strokeStyle = color;
  ctx.beginPath();
  ctx.arc(0,0,51,0,tau);
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.stroke();
  glow(ctx,0,0,52,color+"a0");
  ctx.rotate(t*.55);
  ctx.setLineDash([26,7,4,7]);
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(0,0,58,0,tau);
  ctx.stroke();
  ctx.restore();
}

export interface DestinyMotion {
  after: Destiny;
  start: number;
  duration: number;
  donor?: number;
  rescue?: number;
}

export function drawDestiny(canvas: HTMLCanvasElement, sprites: SpriteAssets, forms: Pair<Form>, boss: Form,
  sourceFacing: "left" | "right", run: Destiny, preview: Destiny | undefined, motion: DestinyMotion | undefined,
  now: number, reduced: boolean) {
  const ctx = canvas.getContext("2d")!;
  const atlas = sprites.image(armorAtlasPath);
  const t = reduced ? 0 : now / 1000;
  const elapsed = motion ? (now - motion.start) / 1000 : 0;
  const resolved = motion && (reduced || elapsed >= .48);
  const p = motion && !reduced ? clamp((elapsed - .48) / (motion.duration - .48)) : 0;
  const outcome = resolved && motion.after.result;
  const rescue = resolved ? motion.rescue : undefined;
  const finale = run.choices.length === 6;
  const won = outcome === "won";
  const lost = outcome === "lost";
  const gold = "#ffcf64";
  ctx.setTransform(2,0,0,2,0,0);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(sky(finale),0,0,480,216);
  for (let i = 0; i < 80; i++) {
    const k = (i*.618 + t*.047)%1;
    const x = i*113%480, y = 170-k*170;
    ctx.fillStyle = i%4 ? "#fef4ff88" : "#ffdfa3";
    if (i%7 === 0) {
      const size = 2.8 + Math.sin(t*2+i)*1.6;
      ctx.fillRect(x-size,y,size*2,1);
      ctx.fillRect(x,y-size,1,size*2);
    } else ctx.fillRect(x,y,1+i%2,1+i%2);
  }
  sigil(ctx,240,64,finale ? 94 : 70,t,finale ? "#d791ff96" : "#bb92ff61");
  const standing = (form: Form, x: number, y: number, size: number, mirror: number, flash: boolean) => {
    const image = sprites.image(form.frames[Math.floor(t*3) % form.frames.length]);
    if (!image.naturalWidth) return;
    const factor = size / Math.max(image.naturalWidth, image.naturalHeight);
    const w = image.naturalWidth * factor, h = image.naturalHeight * factor;
    ctx.save();
    ctx.translate(Math.round(x), Math.round(y));
    ctx.scale(mirror, 1);
    if (flash) ctx.filter = "brightness(2.5)";
    ctx.drawImage(image,-w/2,-h/2,w,h);
    ctx.restore();
  };
  const by = 62 + Math.sin(t*2)*4;
  ctx.save();
  ctx.globalAlpha = won ? 1 - p : 1;
  drawBossAura(ctx,240,by,t);
  ctx.restore();
  standing(boss,240,by,68,1,false);
  const link = rescue !== undefined || (preview?.rescued && !run.rescued);
  const flow = resolved ? rescue !== undefined ? 1 - rescue : motion.donor : undefined;
  // Two intertwined threads carry light in opposite directions through the crest.
  const broken = lost ? 110*p : 0;
  ctx.save();
  ctx.globalAlpha = run.rescued && !won ? .55 : 1;
  for (const direction of [-1,1]) {
    const yAt = (x: number) => 162 + 19 * ((x-240)/130)**2
      + direction * Math.sin((x-240)*.048+t*2) * (link ? 8 : 4);
    ctx.beginPath();
    for (let x = 110; x <= 370; x+=2) {
      if (Math.abs(x-240) < broken) continue;
      if (x===110 || (broken && x >= 240+broken && x-2 < 240+broken)) ctx.moveTo(x,yAt(x));
      else ctx.lineTo(x,yAt(x));
    }
    ctx.strokeStyle = "#ffb84840";
    ctx.lineWidth = link ? 8 : 4;
    ctx.stroke();
    ctx.strokeStyle = direction > 0 ? "#ffe8a6" : "#ffb660";
    ctx.lineWidth = link ? 2 : 1;
    ctx.stroke();
    for (let i=0; i<19; i++) {
      const x = 110 + ((i/19+direction*t*.2)%1+1)%1*260;
      if (Math.abs(x-240) < broken) continue;
      ctx.fillStyle = i%3 ? "#fff8ce" : "#ffbe42";
      const size = link ? 4 : 2;
      ctx.fillRect(x,yAt(x)-size/2,size,size);
    }
  }
  ctx.restore();
  if (flow !== undefined || won) {
    for (let i = 0; i < 44; i++) {
      const f = clamp((p - i*.009) * 1.8);
      const from = (won ? i%2 : flow) ? 370 : 110;
      const to = won ? 240 : 480-from;
      ctx.fillStyle = i%2 ? "#fffac4" : gold;
      ctx.fillRect(from+(to-from)*f, 162 - (won ? 100*f : 0) - Math.sin(f*Math.PI)*(20+i%9*4),4,4);
    }
  }
  glow(ctx,240,162,link ? 65 : 36,"#ffb43caf");
  if (!lost || p < .5) {
    const drop = won && p > .45;
    const y = drop ? 75 + 87 * clamp((p-.45)*2.8) : 162;
    sigil(ctx,240,y,drop ? 34 : 24,-t*2,"#ffdb8faa");
    icon(ctx,atlas,"命运",240,y,drop ? 54 : 33 + Math.sin(t*3)*2,!drop);
  }
  forms.forEach((form,i) => {
    const x = i ? 370 : 110;
    const dead = resolved && motion.after.players[i].hp <= 0;
    const threatened = preview && preview.players[i].hp <= 0;
    const struck = resolved && motion.after.players[i].hp < run.players[i].hp;
    const fade = dead ? p : rescue === i ? Math.sin(p*Math.PI) * .87 : 0;
    const change = (preview ?? (resolved ? motion.after : run)).players[i].hp - run.players[i].hp;
    const color = threatened || change < 0 ? "#ff8794" : change > 0 ? "#83ffce" : link || won ? gold : "#c1a4ff";
    platform(ctx,x,i ? -t : t,color);
    if (change || link) glow(ctx,x,169,49,color+"65");
    if (resolved && !reduced && change && p < .7) {
      ctx.save();
      ctx.globalAlpha = 1-p/.7;
      ctx.fillStyle = color;
      for (let n=0; n<16; n++) {
        const dx = Math.cos(n*2.4)*(18+p*40);
        const dy = (n%5)*7 + p*58;
        ctx.fillRect(x+dx,change>0 ? 197-dy : 135+dy,3,3);
      }
      ctx.restore();
    }
    if (link || run.rescued || won) glow(ctx,x,164,55,"#ffc552aa");
    ctx.save();
    ctx.globalAlpha = 1-fade;
    const shake = struck && !reduced && p < .4 ? Math.sin(p*64)*5 : 0;
    standing(form,x+shake,167,74,spriteMirror(i ? -1 : 1, sourceFacing),!!struck && !reduced && p < .22);
    ctx.restore();
    if (fade > 0) {
      ctx.fillStyle = dead ? "#cfabff" : gold;
      for (let j=0;j<36;j++) ctx.fillRect(x+Math.sin(j*5)*(18+fade*24), 175-j%5*8-fade*(j%7)*10,4,4);
    }
    if (threatened) {
      ctx.fillStyle = "#ff6580"; ctx.font = "bold 22px monospace";
      ctx.fillText("!",x+36,150);
    }
  });
}
