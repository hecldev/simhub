// Declarative event wiring. SimHub's Content Security Policy forbids inline
// handlers (onclick="..."), which would also let injected markup run code,
// so markup names the method to call instead:
//
//   <button data-click="app.navigate" data-arg="planner">
//   <input data-change="components.toggleNoKnownAllergies" data-pass="checked">
//   <input data-input="components.filterUsers">
//
// data-arg passes one string, data-args a JSON array. data-pass then adds the
// event ("event"), the element's checked state ("checked") or value
// ("value"). data-prevent calls preventDefault first. Only methods on the
// objects below can be named, and nothing is ever evaluated as code.
(() => {
  const ROOTS = {
    app: () => app,
    components: () => components,
    tour: () => tour,
    irisImport: () => (typeof irisImport === 'undefined' ? null : irisImport),
    insights: () => (typeof insights === 'undefined' ? null : insights),
    analytics: () => (typeof analytics === 'undefined' ? null : analytics),
    checklists: () => (typeof checklists === 'undefined' ? null : checklists),
    guide: () => (typeof guide === 'undefined' ? null : guide)
  };

  function invoke(el, attr, event) {
    const [root, method, extra] = String(el.getAttribute(attr) || '').split('.');
    const target = !extra && Object.hasOwn(ROOTS, root) ? ROOTS[root]() : null;
    if (!target || typeof target[method] !== 'function') {
      console.error(`Unknown action "${el.getAttribute(attr)}"`);
      return;
    }
    if (el.hasAttribute('data-prevent')) event.preventDefault();
    let args = [];
    if (el.hasAttribute('data-args')) {
      try { args = JSON.parse(el.dataset.args); } catch { args = []; }
    } else if (el.hasAttribute('data-arg')) {
      args = [el.dataset.arg];
    }
    const pass = el.dataset.pass;
    if (pass === 'event') args.push(event);
    else if (pass === 'checked') args.push(el.checked);
    else if (pass === 'value') args.push(el.value);
    return target[method](...args);
  }

  for (const [type, attr] of [['click', 'data-click'], ['change', 'data-change'], ['input', 'data-input']]) {
    document.addEventListener(type, (event) => {
      const el = event.target instanceof Element ? event.target.closest(`[${attr}]`) : null;
      if (el) invoke(el, attr, event);
    });
  }

  // Forms that exist only to group fields (Enter must not reload the page).
  document.addEventListener('submit', (event) => {
    if (event.target.matches('[data-prevent-submit]')) event.preventDefault();
  });
})();
