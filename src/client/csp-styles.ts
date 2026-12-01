// The friends host's CSP forbids inline style attributes. The UI writes layout values as data-s="..." in its
// HTML strings instead, and this hook copies them onto element.style (CSSOM), which the CSP allows.
const apply = (root: Document | Element): void => {
  root.querySelectorAll<HTMLElement>('[data-s]').forEach((el) => {
    el.style.cssText = el.dataset['s'] ?? '';
  });
};
apply(document);
new MutationObserver((records) => {
  for (const r of records) for (const n of r.addedNodes) if (n instanceof HTMLElement) { if (n.dataset['s'] !== undefined) n.style.cssText = n.dataset['s'] ?? ''; apply(n); }
}).observe(document.documentElement, { childList: true, subtree: true });
