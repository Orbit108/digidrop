export const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

export function text(tag: string, value: string, className?: string) {
  const node = document.createElement(tag);
  node.textContent = value;
  if (className) node.className = className;
  return node;
}
