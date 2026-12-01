// The friends host's CSP forbids inline style attributes. The UI writes layout values as data-css="..." in its
// HTML strings instead, and this hook copies them onto element.style (CSSOM), which the CSP allows.
const apply = (root: Document | Element): void => {
  root.querySelectorAll<HTMLElement>('[data-css]').forEach((el) => {
    el.style.cssText = el.dataset['css'] ?? '';
  });
};
apply(document);
new MutationObserver((records) => {
  for (const r of records) for (const n of r.addedNodes) if (n instanceof HTMLElement) { if (n.dataset['css'] !== undefined) n.style.cssText = n.dataset['css'] ?? ''; apply(n); }
}).observe(document.documentElement, { childList: true, subtree: true });
