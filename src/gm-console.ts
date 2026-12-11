import type { GameConfig } from "./config.js";
import { get } from "./dom.js";
import { formatData, type World } from "./world.js";

const addCommand = "addDigimon";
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
    return verb && addCommand.toLowerCase().startsWith(commandKey) ? [`${addCommand.slice(verb.length)} `] : [];
  }
  if (commandKey !== addCommand.toLowerCase()) return [];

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

export function executeGmCommand(world: World, command: string): { ok: boolean; message: string } {
  const { forms, settings: { gm } } = world.config;
  if (!gm.enabled) return { ok: false, message: "GM 命令已关闭。" };
  const match = /^addDigimon\s+(.+)$/i.exec(command.trim());
  if (!match) return { ok: false, message: usage };
  const [, args] = match;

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
      suggestions = [];
      paintCompletion();
    } else if (event.key === "ArrowDown" && suggestions.length > 1 && currentSuffix()) {
      event.preventDefault();
      suggestionIndex = (suggestionIndex + 1) % suggestions.length;
      paintCompletion();
    } else if (event.key === "Tab") {
      const suffix = currentSuffix();
      if (!suffix) return;
      event.preventDefault();
      input.value += suffix;
      suggestions = [];
      paintCompletion();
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
