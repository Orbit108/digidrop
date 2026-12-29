import { arenaRandom } from "./arena.js";

export const chapters = ["命运初现", "抉择", "侵蚀", "羁绊", "苦难", "转机", "命运裁决"];
export const exchanges = 3;
export type Pair<T> = [T, T];
const sides = [0, 1] as const;

// Fixed amounts use a party with 5,000 data each as the reference. Percentages never scale.
const cards = {
  冲击: ["loss", "损失 # 资料", 1000],
  崩坏: ["loss", "损失 # 资料", 2000],
  天罚: ["loss", "损失 # 资料", 3000],
  侵蚀: ["loss", "损失上限的 30%"],
  衰败: ["loss", "损失当前资料的 50%"],
  数据粉碎: ["loss", "清空护盾，再损失 # 资料", 1500],
  修复: ["heal", "恢复 # 资料", 1000],
  恩赐: ["heal", "恢复 # 资料", 1500],
  再生: ["heal", "恢复上限的 50%"],
  复苏: ["heal", "资料回满"],
  净化: ["heal", "解除所有诅咒，恢复 # 资料", 500],
  数据扩容: ["heal", "上限增加 # 并等量恢复", 1000],
  守护: ["guard", "获得 # 护盾", 1500],
  坚壁: ["guard", "获得 # 护盾", 2500],
  庇护: ["guard", "免疫下一次伤害"],
  忍耐: ["guard", "下一次伤害减半"],
  不屈: ["guard", "抵挡一次致命伤，保留 1 资料"],
  虚弱: ["curse", "下一次伤害翻倍"],
  中毒: ["curse", "接下来 3 轮末各损失 #", 500],
  封印: ["curse", "接下来 2 轮无法恢复"],
  脆化: ["curse", "上限降低 #，最低 1,500", 1000],
  破甲: ["curse", "清空护盾，接下来 2 轮无法获得护盾"],
  倒计时: ["curse", "2 轮后损失 # 资料", 3000],
  奉献: ["bond", "将当前资料的 30% 给伙伴"],
  索取: ["bond", "取走伙伴当前资料的 30%"],
  共生: ["bond", "双方平分当前资料总量"],
  替身: ["bond", "代替伙伴承受下一次伤害"],
  共享: ["bond", "接下来 2 轮与伙伴平分自身受到的伤害"],
  共鸣: ["bond", "接下来 2 轮自身恢复时，伙伴也等量恢复"],
  命运碎片: ["rare", "交换机会 +1，最多 3 次"],
  逆转: ["rare", "把自身诅咒转化为增益"],
  时间回溯: ["rare", "自身回到上一轮开始时的状态"],
  孤注一掷: ["rare", "资料降至 1，接下来 2 轮免伤"],
  命运复制: ["rare", "同时承受另一张卡的效果"],
  重裁: ["loss", "损失 # 资料", 3500],
  轻裁: ["loss", "损失 # 资料", 1500],
  天平: ["final", "资料差越大，双方损失越多"],
  最后奉献: ["bond", "将当前资料的 50% 给伙伴"],
  受难: ["loss", "损失 # 资料", 4000],
  反噬: ["curse", "每种诅咒损失 # 资料", 1500],
  审判: ["loss", "损失 # 资料", 2500],
  绝境: ["loss", "当前资料降至 1"],
  同生共死: ["final", "按当前资料比例分担 # 伤害", 6000]
} as const;
export type Fate = keyof typeof cards;
type Round = Pair<Fate>;
export const pools: Round[][] = [
  [["冲击","修复"],["侵蚀","守护"],["衰败","忍耐"],["侵蚀","恩赐"],["冲击","侵蚀"]],
  [["崩坏","坚壁"],["衰败","庇护"],["数据粉碎","守护"],["崩坏","忍耐"],["侵蚀","不屈"],["崩坏","冲击"],["孤注一掷","守护"]],
  [["倒计时","恩赐"],["虚弱","再生"],["中毒","守护"],["脆化","修复"],["封印","侵蚀"],["破甲","崩坏"]],
  [["奉献","崩坏"],["替身","守护"],["共享","冲击"],["索取","冲击"],["共生","侵蚀"],["共鸣","恩赐"],["替身","崩坏"],["逆转","奉献"]],
  [["天罚","冲击"],["数据粉碎","侵蚀"],["崩坏","衰败"],["天罚","虚弱"],["中毒","崩坏"],["倒计时","数据粉碎"]],
  [["复苏","虚弱"],["孤注一掷","净化"],["命运碎片","崩坏"],["逆转","侵蚀"],["时间回溯","冲击"],
    ["命运复制","冲击"],["命运复制","修复"],["数据扩容","崩坏"],["再生","封印"],["庇护","冲击"],["净化","天罚"]]
];
export const verdicts: Record<string, Round> = {
  生与死: ["重裁","轻裁"], 命运天平: ["天平","天平"], 最后的奉献: ["最后奉献","受难"],
  命运反噬: ["反噬","审判"], 绝境: ["绝境","天罚"], 同生共死: ["同生共死","同生共死"]
};
const finals = Object.values(verdicts);
export const verdictName = (round: Round) => Object.keys(verdicts)[finals.findIndex(pair => samePair(pair, round))];
const samePair = (pair: Round, other: Round) => pair[0] === other[0] && pair[1] === other[1]
  || pair[0] === other[1] && pair[1] === other[0];

function member(max: number) {
  return { hp: max, max, shield: 0, guard: false, half: false, endure: false, cover: false,
    weak: false, poison: 0, sealed: 0, brittle: 0, broken: 0, bomb: 0, regen: 0, gift: 0, share: 0, echo: 0, immune: 0 };
}
export type Member = ReturnType<typeof member>;

export interface Destiny {
  ids: Pair<number>;
  initial: Pair<number>;
  deck: Round[];
  choices: boolean[];
  players: Pair<Member>;
  previous: Pair<Member>;
  left: number;
  rescued: boolean;
  rescuedSide?: number;
  result?: "won" | "lost";
}

// Scale the fixed impacts to the pair's opening strength, rounded to 50 data.
function amount(run: Destiny, value: number) {
  return Math.max(1, Math.round(value * (run.initial[0] + run.initial[1]) / 500000) * 50);
}
function value(run: Destiny, card: Fate) {
  return amount(run, cards[card][2] ?? 0);
}
export function describe(run: Destiny, card: Fate) {
  const [kind, label] = cards[card];
  return { kind, label: label.replace("#", value(run, card).toLocaleString("en-US")) };
}
export function verdictInfo(run: Destiny) {
  const [a, b] = run.deck[6];
  if (a === "天平") {
    const tiers = [500, 1500, 3000, 4000].map(n => amount(run, n));
    return "资料差 ≤500 / ≤1500 / ≤3000 / 更高，双方各损失 " + tiers.join(" / ");
  }
  if (a === b) return describe(run, a).label;
  return "左 " + describe(run, a).label + "　右 " + describe(run, b).label;
}

export function statusList(p: Member) {
  return [p.guard && "庇护", p.half && "忍耐", p.endure && "不屈", p.cover && "替身",
    p.weak && "虚弱", p.brittle && "脆化", p.broken && "破甲" + p.broken, p.poison && "中毒" + p.poison,
    p.bomb && "倒计时" + p.bomb, p.sealed && "封印" + p.sealed, p.immune && "免伤" + p.immune,
    p.share && "共享" + p.share, p.echo && "共鸣" + p.echo, p.regen && "再生" + p.regen, p.gift && "回馈" + p.gift
  ].filter(Boolean).join(" · ");
}

function cleanse(p: Member) {
  p.max += p.brittle;
  p.brittle = p.bomb = p.poison = p.sealed = p.broken = 0;
  p.weak = false;
}
function damage(p: Member, n: number) {
  if (n <= 0 || p.immune) return;
  if (p.guard) { p.guard = false; return; }
  if (p.weak) { p.weak = false; n *= 2; }
  if (p.half) { p.half = false; n = Math.round(n / 2); }
  const absorb = Math.min(n, p.shield);
  p.shield -= absorb;
  p.hp -= n - absorb;
  if (p.hp <= 0 && p.endure) { p.endure = false; p.hp = 1; }
}

export function canExchange(run: Destiny) {
  const round = run.deck[run.choices.length];
  return !run.result && run.left > 0 && round[0] !== round[1];
}

// One immutable transition drives the preview, puzzle search, save validation and actual play.
export function decide(run: Destiny, swap: boolean): Destiny | undefined {
  if (run.result || (swap && !canExchange(run))) return;
  const round = run.deck[run.choices.length];
  const effects: Round = swap ? [round[1], round[0]] : [...round];
  if (effects[0] === "命运复制") effects[0] = effects[1];
  if (effects[1] === "命运复制") effects[1] = effects[0];
  const players: Pair<Member> = [{ ...run.players[0] }, { ...run.players[1] }];
  const next: Destiny = { ...run, players, previous: run.players, choices: [...run.choices, swap], left: run.left - Number(swap) };
  const heal = (i: number, n: number) => {
    const p = players[i], ally = players[1-i];
    const gain = p.sealed ? 0 : Math.min(p.max - p.hp, n);
    p.hp += gain;
    if (p.echo && !ally.sealed) ally.hp = Math.min(ally.max, ally.hp + gain);
  };
  const shield = (p: Member, n: number) => {
    if (!p.broken) p.shield = Math.min(4000, p.shield + n);
  };
  for (const i of sides) {
    const p = players[i], c = effects[i];
    if (c === "时间回溯") Object.assign(p, run.previous[i]);
    if (c === "净化") { cleanse(p); heal(i, value(run, c)); }
    if (c === "逆转") {
      const { weak, poison, sealed, broken, bomb } = p;
      cleanse(p);
      if (weak) p.half = true;
      if (poison) p.regen = poison;
      if (sealed) heal(i, value(run, "恩赐"));
      if (broken) shield(p, value(run, "守护"));
      if (bomb) p.gift = bomb;
    }
  }
  for (const i of sides) {
    const p = players[i], c = effects[i];
    switch (c) {
      case "守护": case "坚壁": shield(p, value(run, c)); break;
      case "庇护": p.guard = true; break;
      case "不屈": p.endure = true; break;
      case "忍耐": p.half = true; break;
      case "替身": p.cover = true; break;
      case "命运碎片": next.left = Math.min(exchanges, next.left + 1); break;
      case "破甲": case "数据粉碎": p.shield = 0; break;
      case "脆化": {
        const loss = Math.max(0, Math.min(p.max - 1500, value(run, c)));
        p.brittle += loss;
        p.max -= loss;
        p.hp = Math.min(p.hp, p.max);
        break;
      }
    }
  }
  for (const i of sides) {
    const p = players[i], c = effects[i], ally = players[1-i];
    switch (c) {
      case "修复": case "恩赐": heal(i, value(run, c)); break;
      case "复苏": heal(i, p.max); break;
      case "再生": heal(i, Math.round(p.max / 2)); break;
      case "数据扩容": p.max += value(run, c); heal(i, value(run, c)); break;
      case "孤注一掷": case "绝境": p.hp = 1; break;
      case "共生": {
        const total = p.hp + ally.hp;
        players[0].hp = Math.min(players[0].max, Math.ceil(total / 2));
        players[1].hp = Math.min(players[1].max, Math.floor(total / 2));
        break;
      }
      case "索取": case "奉献": case "最后奉献": {
        const donor = c === "索取" ? ally : p;
        const n = Math.floor(donor.hp * (c === "最后奉献" ? .5 : .3));
        donor.hp -= n;
        heal(c === "索取" ? i : 1-i, n);
        break;
      }
    }
  }

  // Redirect only once. Both sides' incoming hits are computed before checking for defeat.
  function hit(i: number, n: number) {
    if (n <= 0) return;
    const p = players[i], ally = players[1-i];
    if (ally.cover) { ally.cover = false; damage(ally, n); }
    else if (p.share) { damage(p, Math.ceil(n / 2)); damage(ally, Math.floor(n / 2)); }
    else damage(p, n);
  }
  const diff = Math.abs(players[0].hp - players[1].hp);
  const total = players[0].hp + players[1].hp;
  const blows = players.map((p, i) => {
    const c = effects[i];
    switch (c) {
      case "冲击": case "崩坏": case "天罚": case "数据粉碎": case "重裁": case "轻裁": case "受难": case "审判": return value(run, c);
      case "侵蚀": return Math.round(p.max * .3);
      case "衰败": return Math.floor(p.hp / 2);
      case "反噬": return [p.weak, p.poison, p.brittle, p.sealed, p.broken, p.bomb].filter(Boolean).length * value(run,c);
      case "天平": return amount(run, diff <= 500 ? 500 : diff <= 1500 ? 1500 : diff <= 3000 ? 3000 : 4000);
      case "同生共死": {
        const n = value(run,c), first = Math.round(n * players[0].hp / total);
        return i ? n - first : first;
      }
      default: return 0;
    }
  });
  for (const i of sides) hit(i, blows[i]);
  for (const i of sides) {
    const p = players[i];
    if (p.regen) heal(i, value(run, "中毒"));
    if (p.gift === 1) heal(i, value(run, "倒计时"));
    if (p.poison) hit(i, value(run, "中毒"));
    if (p.bomb === 1) hit(i, value(run, "倒计时"));
  }
  for (const i of sides) {
    const p = players[i];
    for (const k of ["poison","sealed","broken","bomb","regen","gift","share","echo","immune"] as const) {
      if (p[k]) p[k]--;
    }
    switch (effects[i]) {
      case "中毒": p.poison = 3; break;
      case "封印": p.sealed = 2; break;
      case "破甲": p.broken = 2; break;
      case "倒计时": p.bomb = 2; break;
      case "虚弱": p.weak = true; break;
      case "共享": p.share = 2; break;
      case "共鸣": p.echo = 2; break;
      case "孤注一掷": p.immune = 2; break;
    }
  }
  const fallen = players.filter(p => p.hp <= 0);
  if (fallen.length === 1 && !run.rescued) {
    const donor = players.find(p => p.hp > 0)!;
    const gift = Math.floor(donor.hp / 2);
    if (fallen[0].hp + gift > 0) {
      donor.hp -= gift;
      fallen[0].hp = Math.min(fallen[0].max, fallen[0].hp + gift);
      next.rescued = true;
      next.rescuedSide = players.indexOf(fallen[0]);
      next.left = Math.min(exchanges, next.left + 1);
    }
  }
  if (players.some(p => p.hp <= 0)) next.result = "lost";
  else if (next.choices.length === chapters.length) next.result = "won";
  return next;
}

export function initialDestiny(ids: Pair<number>, initial: Pair<number>, deck: Round[]): Destiny {
  const players: Pair<Member> = [member(initial[0]), member(initial[1])];
  return { ids, initial, deck, choices: [], players, previous: players, left: exchanges, rescued: false };
}

// Enumerate the legal choice tree. Prefer decks where changing fate matters.
export function paths(run: Destiny) {
  let wins = 0, clean = 0, losses = 0;
  function visit(state: Destiny) {
    if (state.result === "lost") { losses++; return; }
    if (state.result === "won") {
      wins++;
      if (!state.rescued) clean++;
      return;
    }
    visit(decide(state, false)!);
    if (canExchange(state)) visit(decide(state, true)!);
  }
  visit(run);
  return { wins, clean, losses };
}

export function dealDestiny(ids: Pair<number>, initial: Pair<number>, seed: number) {
  const random = arenaRandom(seed);
  let fallback: Destiny | undefined;
  for (let attempt = 0; attempt < 48; attempt++) {
    const deck: Round[] = [];
    for (const pool of [...pools, finals]) {
      const pair = pool[Math.floor(random() * pool.length)];
      deck.push(random() < .5 ? [pair[1], pair[0]] : [...pair]);
    }
    if (deck.flat().filter(c => cards[c][0] === "rare").length > 2) continue;
    if (deck.some((pair, i) => i > 1 && pair.some(c => deck[i-1].includes(c) && deck[i-2].includes(c)))) continue;
    const run = initialDestiny(ids, initial, deck);
    const { wins, clean, losses } = paths(run);
    if (!clean) continue;
    fallback ??= run;
    if (losses >= wins / 2 && wins >= losses / 8) return run;
  }
  // A low-risk sequence if all sampled decks were impossible.
  return fallback ?? initialDestiny(ids, initial, [
    ["侵蚀","守护"], ["衰败","庇护"], ["再生","虚弱"], ["共鸣","恩赐"],
    ["衰败","崩坏"], ["复苏","虚弱"], ["绝境","天罚"]
  ]);
}

export function restoreDestiny(saved: Destiny) {
  const { ids, initial, deck, choices } = saved;
  if (!Array.isArray(ids) || ids.length !== 2 || ids[0] === ids[1]
    || !Array.isArray(initial) || initial.length !== 2 || !initial.every(n => Number.isSafeInteger(n) && n > 0)
    || !Array.isArray(deck) || deck.length !== chapters.length
    || !deck.every((pair,i) => Array.isArray(pair) && pair.length === 2 && (pools[i] ?? finals).some(p => samePair(p, pair)))
    || !Array.isArray(choices) || choices.length >= chapters.length) return;
  let run = initialDestiny(ids, initial, deck);
  for (const swap of choices) {
    if (typeof swap !== "boolean") return;
    const next = decide(run, swap);
    if (!next || next.result) return;
    run = next;
  }
  return run;
}
