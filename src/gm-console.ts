import { armors, isArmor } from "./armor.js";
import type { GameConfig } from "./config.js";
import { get } from "./dom.js";
import { formatData, type World } from "./world.js";

const commands = ["addDigimon", "addRelic", "addArmor", "relicStatus", "rift"];
const dataOption = "--data";
const usage = "用法：addDigimon 形态 ID 或名称 [--data 初始资料]";
const normalize = (name: string) => name.normalize("NFKC").toLowerCase();
type Forms = GameConfig["forms"];

function findForms(forms: Forms, name: string) {
  const exact = forms.get(name);
  if (exact) return [exact];
  const key = normalize(name);
  return [...forms.values()].filter(form => normalize(form.id) === key || normalize(form.name) === key);
}

export function gmCompletions(forms: Forms, input: string): string[] {
  const [, verb = "", args] = /^(\S+)(?:\s+(.*))?$/.exec(input.trimStart()) ?? [];
  const commandKey = verb.toLowerCase();
  if (args === undefined) {
    return verb ? commands.filter(command => command.toLowerCase().startsWith(commandKey))
      .map(command => command.slice(verb.length) + (command === "relicStatus" ? "" : " ")).filter(Boolean) : [];
  }
  if (commandKey === "addrelic" || commandKey === "addarmor") {
    return armors.filter(name => name.startsWith(args) && name !== args).map(name => name.slice(args.length));
  }
  if (commandKey !== "adddigimon") return [];

  const option = /\s+(-.*)$/.exec(args);
  const name = (option ? args.slice(0, option.index) : args).trimEnd();
  if (!name) return [];
  const suffixes = new Set<string>();
  const flag = option?.[1] ?? "";
  if ((option || args !== name) && dataOption.startsWith(flag.toLowerCase()) && findForms(forms, name).length === 1) {
    suffixes.add(`${dataOption.slice(flag.length)} `);
  }
  if (option) return [...suffixes];

  const prefix = normalize(args);
  for (const form of forms.values()) {
    for (const candidate of [form.id, form.name]) {
      if (candidate.length <= args.length || normalize(candidate.slice(0, args.length)) !== prefix) continue;
      const suffix = candidate.slice(args.length);
      const matches = findForms(forms, args + suffix);
      if (matches.length === 1 && matches[0] === form) suffixes.add(`${suffix} `);
    }
    if (suffixes.size >= 6) break;
  }
  return [...suffixes].slice(0, 6);
}

function relicStatus(world: World) {
  const { relic, nextRelicAt, tick, tickRate } = world.state;
  if (relic) {
    if (relic.droppedAt !== undefined) return `${relic.armor}装甲待拾取，拾取后开始下一轮计时。`;
    const diggers = world.state.entities.filter(body => body.kind === "creature" && world.isDigging(body)).length;
    const progress = Math.floor(relic.work * 100 / world.digTicks);
    return `${relic.armor}遗迹 · 已挖掘 ${progress}% · ${diggers} 只正在挖掘`;
  }
  if (nextRelicAt === undefined) return "牧场开始运行后安排下一处遗迹。";
  const seconds = Math.max(0, Math.ceil((nextRelicAt - tick) / tickRate));
  return `下一处遗迹还需运行 ${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒。`;
}

export function executeGmCommand(world: World, command: string): { ok: boolean; message: string; readOnly?: boolean } {
  const { forms, settings: { gm } } = world.config;
  if (!gm.enabled) return { ok: false, message: "GM 命令已关闭。" };
  const [, verb, args = ""] = /^(\S+)(?:\s+(.+))?$/.exec(command.trim()) ?? [];
  const key = verb?.toLowerCase();
  if (key === "rift") {
    if (!isArmor(args) || !world.addRift(args)) return { ok: false, message: "已有试炼或指定的试炼不存在。用法：rift 奇迹 或 rift 命运" };
    return { ok: true, message: `已生成${args}试炼。` };
  }
  if (key === "relicstatus") {
    if (args) return { ok: false, message: "relicStatus 无需参数。" };
    return { ok: true, readOnly: true, message: relicStatus(world) };
  }
  if (key === "addrelic" || key === "addarmor") {
    const [name, option, extra] = args.split(/\s+/);
    if (!isArmor(name)) return { ok: false, message: `请指定徽章名，可选${armors.join("、")}。` };
    if (key === "addrelic") {
      if (extra || (option && option.toLowerCase() !== "--replace")) {
        return { ok: false, message: "用法：addRelic 徽章名 [--replace]" };
      }
      if (!world.addRelic(name, !!option)) {
        return { ok: false, message: `已有遗迹或待拾取装甲。要替换它，请输入 addRelic ${name} --replace` };
      }
      return { ok: true, message: `已生成${name}徽章遗迹。` };
    }
    const amount = option === undefined ? 1 : Number(option);
    if (extra || (option && !/^\d+$/.test(option)) || !world.addArmor(name, amount)) {
      return { ok: false, message: "用法：addArmor 徽章名 [数量]，数量须为正整数且库存不能溢出。" };
    }
    return { ok: true, message: `已获得${name}装甲 ×${formatData(amount)}，现有 ${formatData(world.state.armorStock![name]!)} 枚。` };
  }
  if (key !== "adddigimon") return { ok: false, message: `可用命令：${commands.join("、")}` };

  const flag = /(?:^|\s)--data(?=\s|$)/i.exec(args);
  const name = (flag ? args.slice(0, flag.index) : args).trim();
  if (!name) return { ok: false, message: usage };
  let data: number | undefined;
  if (flag) {
    const value = args.slice(flag.index + flag[0].length).trim();
    data = Number(value);
    if (!/^\d+$/.test(value) || !Number.isSafeInteger(data) || data > gm.maxInitialData) {
      return { ok: false, message: `初始资料需为 0 到 ${formatData(gm.maxInitialData)} 之间的整数。` };
    }
  }

  const matches = findForms(forms, name);
  if (matches.length === 0) return { ok: false, message: `找不到数码兽「${name}」。` };
  if (matches.length > 1) return { ok: false, message: `请选择形态 ID：${matches.map(form => form.id).join("、")}` };

  const form = matches[0];
  const creature = world.addDigimon(form.id, data);
  return creature
    ? { ok: true, message: `已添加 ${form.name}，初始资料 ${formatData(creature.data)}。` }
    : { ok: false, message: "牧场已满，请先腾出一个在场位置。" };
}

export function bindGmConsole(forms: Forms, execute: (command: string) => ReturnType<typeof executeGmCommand>) {
  const panel = get<HTMLFormElement>("gm-console");
  const input = get<HTMLInputElement>("gm-command");
  const status = get("gm-status");
  const preview = get("gm-preview");
  const prefix = get("gm-prefix");
  const completion = get("gm-completion");
  let suggestions: string[] = [];
  let suggestionIndex = 0;
  let lastCommand = "";
  let composing = false;
  let previousFocus: HTMLElement | null = null;

  function currentSuffix() {
    const atEnd = input.selectionStart === input.value.length && input.selectionEnd === input.value.length;
    return atEnd && !composing && input.ownerDocument.activeElement === input ? suggestions[suggestionIndex] ?? "" : "";
  }

  function paintCompletion() {
    prefix.textContent = input.value;
    completion.textContent = currentSuffix();
    preview.scrollLeft = input.scrollLeft;
  }

  function updateSuggestions() {
    suggestions = composing ? [] : gmCompletions(forms, input.value);
    suggestionIndex = 0;
    paintCompletion();
  }

  input.addEventListener("input", updateSuggestions);
  input.addEventListener("compositionstart", () => {
    composing = true;
    paintCompletion();
  });
  input.addEventListener("compositionend", () => {
    composing = false;
    updateSuggestions();
  });
  for (const event of ["focus", "blur", "select", "click", "keyup", "scroll"]) input.addEventListener(event, paintCompletion);
  input.addEventListener("keydown", event => {
    if (composing || event.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    if (event.key === "ArrowUp" && lastCommand) {
      event.preventDefault();
      input.value = lastCommand;
      updateSuggestions();
    } else if (event.key === "ArrowDown" && suggestions.length > 1 && currentSuffix()) {
      event.preventDefault();
      suggestionIndex = (suggestionIndex + 1) % suggestions.length;
      paintCompletion();
    } else if (event.key === "Tab") {
      const suffix = currentSuffix();
      if (!suffix) return;
      event.preventDefault();
      input.value += suffix;
      updateSuggestions();
    }
  });
  panel.addEventListener("submit", event => {
    event.preventDefault();
    if (composing || !input.value.trim()) return;
    lastCommand = input.value.trim();
    const { ok, message } = execute(lastCommand);
    status.textContent = message;
    status.toggleAttribute("data-error", !ok);
    if (ok) input.value = "";
    suggestions = [];
    paintCompletion();
  });

  function close() {
    const returnFocus = panel.contains(panel.ownerDocument.activeElement);
    panel.hidden = true;
    if (returnFocus && previousFocus?.ownerDocument === panel.ownerDocument) previousFocus.focus({ preventScroll: true });
    previousFocus = null;
  }

  function handleKey(event: KeyboardEvent) {
    if (composing || event.isComposing || event.currentTarget !== panel.ownerDocument) return;
    const target = event.target as Element | null;
    if (target?.closest?.("dialog[open]")) return;
    if (event.key === "Escape" && !panel.hidden) {
      event.preventDefault();
      close();
      return;
    }
    const isBackquote = event.key === "`" || (event.code === "Backquote" && !event.shiftKey);
    if (!isBackquote || event.repeat || event.ctrlKey || event.altKey || event.metaKey) return;
    if (panel.hidden && target?.closest?.("input, textarea, [contenteditable]:not([contenteditable='false'])")) return;
    event.preventDefault();
    if (!panel.hidden) close();
    else {
      previousFocus = panel.ownerDocument.activeElement as HTMLElement | null;
      panel.hidden = false;
      input.focus({ preventScroll: true });
      updateSuggestions();
    }
  }

  return { panel, close, handleKey };
}
