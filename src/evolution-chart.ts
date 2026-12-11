import type { Form, JogressEvolution } from "./config.js";
import { evolutionGraph, type EvolutionLevel } from "./evolution-graph.js";

export function drawEvolutionChart(
  forms: ReadonlyMap<string, Form>,
  focus: string,
  createNode: (form: Form, level: EvolutionLevel) => HTMLElement,
  jogress: readonly JogressEvolution[] = []
) {
  const columns = evolutionGraph(forms, focus, jogress);
  const cardWidth = 112;
  const cardHeight = 104;
  const columnStep = 138;
  const rowStep = 116;
  const padding = 12;
  const rows = Math.max(1, ...columns.map(column => column.forms.length));
  const centerColumn = columns.length > 1 ? 1 : 0;
  const width = padding * 2 + centerColumn * 2 * columnStep + cardWidth;
  const height = padding * 2 + (rows - 1) * rowStep + cardHeight;
  const center = { x: width / 2, y: height / 2 };
  const board = document.createElement("div");
  board.className = "evolution-board";
  board.style.width = `${width}px`;
  board.style.height = `${height}px`;

  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  canvas.className = "evolution-connectors";
  canvas.width = canvas.height = 0;
  const ctx = canvas.getContext("2d")!;
  board.append(canvas);

  const connectors = new Path2D();
  for (const { level, forms: nodes } of columns) {
    const x = padding + (centerColumn + level) * columnStep;
    for (const [index, form] of nodes.entries()) {
      const y = center.y + (index - (nodes.length - 1) / 2) * rowStep;
      const node = createNode(form, level);
      node.classList.add("evolution-node");
      node.style.inset = `calc(50% + ${y - center.y - cardHeight / 2}px) auto auto ${x / width * 100}%`;
      node.style.width = `${cardWidth / width * 100}%`;
      node.style.height = `${cardHeight}px`;
      board.append(node);
      if (level === 0) continue;

      const fromX = level < 0 ? x + cardWidth : center.x + cardWidth / 2;
      const toX = level < 0 ? center.x - cardWidth / 2 : x;
      const fromY = level < 0 ? y : center.y;
      const toY = level < 0 ? center.y : y;
      const middle = (fromX + toX) / 2;
      connectors.moveTo(fromX, fromY);
      connectors.lineTo(middle, fromY);
      connectors.lineTo(middle, toY);
      connectors.lineTo(toX, toY);
      connectors.moveTo(toX - 5, toY - 3);
      connectors.lineTo(toX, toY);
      connectors.lineTo(toX - 5, toY + 3);
    }
  }
  const viewport = document.createElement("div");
  viewport.className = "evolution-viewport";
  viewport.tabIndex = 0;
  viewport.setAttribute("role", "region");
  viewport.setAttribute("aria-label", "进化图谱，左侧为直接前置，右侧为直接后续");
  viewport.append(board);
  // Include the area that can slide into view during a pan.
  function paintConnectors() {
    const boardWidth = board.clientWidth;
    const boardHeight = board.clientHeight;
    const paintWidth = Math.min(boardWidth, viewport.clientWidth);
    const paintHeight = Math.min(boardHeight, viewport.clientHeight * 2);
    if (!paintWidth || !paintHeight) return;
    const left = Math.max(0, viewport.scrollLeft - board.offsetLeft);
    const top = Math.max(0, Math.min(boardHeight - paintHeight, viewport.scrollTop - board.offsetTop - viewport.clientHeight / 2));
    const ratio = window.devicePixelRatio || 1;
    const pixelWidth = Math.ceil(paintWidth * ratio);
    const pixelHeight = Math.ceil(paintHeight * ratio);
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }
    canvas.style.inset = `${top}px auto auto ${left}px`;
    canvas.style.width = `${paintWidth}px`;
    canvas.style.height = `${paintHeight}px`;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, pixelWidth, pixelHeight);
    ctx.setTransform(ratio * boardWidth / width, 0, 0, ratio, -left * ratio, ((boardHeight - height) / 2 - top) * ratio);
    ctx.strokeStyle = "#79cfc7";
    ctx.lineWidth = 1.5;
    ctx.lineJoin = "round";
    ctx.stroke(connectors);
  }
  viewport.addEventListener("scroll", paintConnectors, { passive: true });
  return { viewport, paintConnectors };
}
