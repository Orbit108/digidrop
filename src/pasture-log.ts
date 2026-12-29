import { armorBarHeight } from "./armor-effects.js";
import { get, text } from "./dom.js";
import type { GameEvent, World } from "./world.js";

function logTime(seconds: number) {
  return [Math.floor(seconds / 60), seconds % 60].map(value => String(value).padStart(2, "0")).join(":");
}

function renderMessage(container: HTMLElement, event: GameEvent) {
  container.replaceChildren();
  let start = 0;
  for (const subject of event.subjects ?? []) {
    if (!subject.favorite) continue;
    container.append(event.text.slice(start, subject.end), text("span", "★", "log-star"));
    start = subject.end;
  }
  container.append(event.text.slice(start));
}

export function bindPastureLog(world: World) {
  const panel = get("pasture-log");
  panel.style.setProperty("--armor-height", `${100 * armorBarHeight / world.config.settings.field.height}%`);
  const toggle = get<HTMLButtonElement>("log-toggle");
  const latest = get("log-latest");
  const entries = get("log-entries");
  const favorites = get<HTMLInputElement>("log-favorites");
  const { events, tickRate } = world.state;
  let shown: GameEvent | undefined | null = null;
  let drag: { id: number; y: number; top: number } | undefined;

  function update() {
    const newest = events.at(-1);
    if (newest === shown) return;
    // Keep the visible history still while reading older rows, even as the event buffer rolls over.
    if (!entries.hidden && (drag || entries.scrollTop > 0)) return;
    shown = newest;
    const visible = favorites.checked ? events.filter(event => event.subjects?.some(subject => subject.favorite)) : events;
    const last = visible.at(-1);
    const empty = favorites.checked ? "暂无收藏个体记录" : "暂无记录";
    if (last) renderMessage(latest, last);
    else latest.textContent = empty;
    if (!entries.hidden) {
      entries.dataset.empty = empty;
      entries.replaceChildren(...visible.slice().reverse().map(event => {
        const row = document.createElement("li");
        row.dataset.kind = event.kind;
        const time = logTime(Math.floor(event.tick / tickRate));
        const message = document.createElement("span");
        renderMessage(message, event);
        row.append(text("span", time, "mono"), message);
        return row;
      }));
    }
  }

  function reset() {
    entries.scrollTop = 0;
    shown = null;
    update();
  }
  favorites.addEventListener("change", reset);

  function expand(open: boolean) {
    entries.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
    reset();
  }
  toggle.addEventListener("click", () => expand(entries.hidden));
  panel.addEventListener("keydown", event => {
    if (event.key === "Escape" && !entries.hidden) {
      expand(false);
      toggle.focus({ preventScroll: true });
    }
  });

  // Touch uses native scrolling and momentum. On desktop, also allow dragging the text itself.
  entries.addEventListener("pointerdown", event => {
    if (event.pointerType === "touch" || event.button !== 0 || !event.isPrimary || drag) return;
    if (event.clientX >= entries.getBoundingClientRect().left + entries.clientWidth) return;
    entries.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, y: event.clientY, top: entries.scrollTop };
  });
  entries.addEventListener("pointermove", event => {
    if (drag?.id === event.pointerId) entries.scrollTop = drag.top + drag.y - event.clientY;
  });
  entries.addEventListener("lostpointercapture", event => {
    if (drag?.id !== event.pointerId) return;
    drag = undefined;
    update();
  });
  entries.addEventListener("scroll", update, { passive: true });

  function dismissOutside(event: MouseEvent) {
    if (entries.hidden || event.button !== 0 || panel.contains(event.target as Node)) return false;
    expand(false);
    return true;
  }
  return { update, reset, dismissOutside };
}
