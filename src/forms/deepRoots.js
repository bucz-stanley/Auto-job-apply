// Runs in the page, before the page's own code, on sites whose form is built from open shadow roots.
// The page scripts look controls up on `document`. A control inside a web component is not found
// that way, so on these sites `document` also looks inside every open shadow root, after its own
// tree. Only the page's `document` object changes; a component looks things up on its own root, which
// is not touched. The list of sites is put in where `sites` is set below. No imports, no timers.
(() => {
  const sites = __SITES__;
  const host = location.hostname;
  if (!sites.some((s) => host === s || host.endsWith("." + s))) return;
  if (Object.prototype.hasOwnProperty.call(document, "__awjDeep")) return;
  Object.defineProperty(document, "__awjDeep", { value: true });

  const nativeAll = Document.prototype.querySelectorAll;
  const nativeOne = Document.prototype.querySelector;
  const nativeId = Document.prototype.getElementById;

  // Every open shadow root under the document, outermost first. Remembered for a moment: a read of
  // the page asks many times in a row, and the tree does not change between two of the asks.
  let cached = null;
  let at = 0;
  const roots = () => {
    const now = Date.now();
    if (cached && now - at < 40) return cached;
    const out = [];
    const walk = (node) => {
      // The document's own lookup is the one replaced below, so the walk uses the original.
      for (const el of node === document ? nativeAll.call(document, "*") : node.querySelectorAll("*")) {
        if (el.shadowRoot) {
          out.push(el.shadowRoot);
          walk(el.shadowRoot);
        }
      }
    };
    walk(document);
    cached = out;
    at = now;
    return out;
  };

  const define = (name, fn) => Object.defineProperty(document, name, { value: fn, configurable: true, writable: true });
  define("querySelectorAll", function (selector) {
    const found = [...nativeAll.call(document, selector)];
    for (const r of roots()) for (const el of r.querySelectorAll(selector)) found.push(el);
    return found;
  });
  define("querySelector", function (selector) {
    const own = nativeOne.call(document, selector);
    if (own) return own;
    for (const r of roots()) {
      const el = r.querySelector(selector);
      if (el) return el;
    }
    return null;
  });
  define("getElementById", function (id) {
    const own = nativeId.call(document, id);
    if (own) return own;
    for (const r of roots()) {
      const el = r.getElementById ? r.getElementById(id) : null;
      if (el) return el;
    }
    return null;
  });
})();
