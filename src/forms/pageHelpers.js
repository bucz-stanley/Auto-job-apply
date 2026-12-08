// Runs inside the page through the fill runner (src/browser/formRunner.ts).
// Installs window.__awj: small read-only helpers plus the few writes the
// runner cannot do with real input events. Nothing here is page-supplied code.
(() => {
  const q = (s) => document.querySelector(s);
  // An attribute value inside a quoted CSS selector: backslashes and quotes escaped.
  const attr = (v) => v.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  // The words of an element. An icon's fallback text ("SVGs not supported by this browser.") is not one of them.
  const text = (el) => (el ? (el.innerText || el.textContent || "").replace(/SVGs? not supported by this browser\.?/gi, "").replace(/\s+/g, " ").trim() : "");
  const visible = (el) => {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    const st = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && st.visibility !== "hidden" && st.display !== "none";
  };
  const center = (el) => {
    // Instant: a page with smooth scrolling would otherwise report the position before the scroll.
    el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, ok: r.width > 0 && r.height > 0 };
  };
  // Web components draw a list in shadow roots of their own, and keep the focus there. These read through them; on a page with none they give what the plain calls give.
  // Rows a component passes into another's slot are drawn inside it, though they sit elsewhere in the document, so slots are followed too.
  const deepAll = (root, sel) => {
    const out = [...root.querySelectorAll(sel)];
    for (const el of root.querySelectorAll("*")) {
      if (el.shadowRoot) out.push(...deepAll(el.shadowRoot, sel));
      if (el.tagName === "SLOT") {
        for (const a of el.assignedElements({ flatten: true })) {
          if (a.matches(sel)) out.push(a);
          out.push(...deepAll(a, sel));
          if (a.shadowRoot) out.push(...deepAll(a.shadowRoot, sel));
        }
      }
    }
    return [...new Set(out)];
  };
  const activeEl = () => {
    let a = document.activeElement;
    while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement;
    return a;
  };
  const fromPoint = (x, y) => {
    let el = document.elementFromPoint(x, y);
    while (el && el.shadowRoot) {
      const inner = el.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === el) break;
      el = inner;
    }
    return el;
  };
  // True when `inner` is `outer` or sits somewhere under it as the page draws it: the host of a shadow root is the parent of what that root holds,
  // and text a component passes into another's slot is drawn inside the slot, though it is not under it in the document.
  const withinComposed = (outer, inner) => {
    for (let c = inner; c; c = c.assignedSlot || (c.parentNode instanceof ShadowRoot ? c.parentNode.host : c.parentNode)) if (c === outer) return true;
    return false;
  };
  // The Experience and Education sections of a SmartRecruiters form, by the tags of the components that draw them.
  const entryTags = {
    experience: {
      section: "oc-experience",
      form: "oc-experience-edit-form",
      card: "oc-experience-entry",
      parts: { title: "oc-job-title-autocomplete", company: "oc-company-autocomplete", description: "oc-textarea", from: '[data-test="experience-date-from"]', to: '[data-test="experience-date-to"]', current: '[data-test="experience-current"]' },
    },
    education: {
      section: "oc-education",
      form: "oc-education-edit-form",
      card: "oc-education-entry",
      parts: { institution: "oc-institution-autocomplete", major: '[data-test="education-major"]', degree: '[data-test="education-degree"]', description: "oc-textarea", from: '[data-test="education-date-from"]', to: '[data-test="education-date-to"]', current: '[data-test="education-current"]' },
    },
  };
  // One pass over the page and every shadow root in it. Slots are not followed: what a slot shows sits in its host's own
  // children, which the pass reaches anyway. `deepAll` follows them for lists, and on a page built of many nested
  // components (SmartRecruiters) that makes each call slow, so the entry helpers use this instead.
  const deepFind = (root, sel) => {
    const out = [];
    const walk = (n) => {
      for (let c = n.firstElementChild; c; c = c.nextElementSibling) {
        if (c.matches(sel)) out.push(c);
        if (c.shadowRoot) walk(c.shadowRoot);
        walk(c);
      }
    };
    if (root.shadowRoot) walk(root.shadowRoot);
    walk(root);
    return out;
  };
  const entryForm = (section) => deepFind(document, entryTags[section].form).find(visible) || null;
  // One control of the open entry: the box inside a part's component, or the Save and Cancel buttons by their words.
  const entryPart = (section, part) => {
    const form = entryForm(section);
    if (!form) return null;
    if (part === "save" || part === "cancel") {
      const b = deepFind(form, "spl-button").find((x) => (x.textContent || "").trim().toLowerCase() === part);
      return b ? deepFind(b, "button")[0] || b : null;
    }
    const host = deepFind(form, entryTags[section].parts[part])[0];
    if (!host) return null;
    const boxes = deepFind(host, "input, textarea").filter((i) => i.type !== "hidden");
    if (part === "current") return boxes.find((i) => i.type === "checkbox") || null;
    return boxes.find((i) => i.type !== "number" && i.type !== "checkbox") || null;
  };
  // A select drawn by a web component records its choice as the `value` of the component around its button, and the button shows a picture
  // (a flag), not words. The choice is read as the words of the component's own option with that value ("US" is "United States").
  const componentChoice = (button) => {
    let c = button;
    for (let i = 0; c && i < 8; i++, c = c.parentNode instanceof ShadowRoot ? c.parentNode.host : c.parentElement) {
      if (c.tagName.includes("-") && c.hasAttribute("value")) {
        const v = c.getAttribute("value");
        if (!v) return "";
        const rows = deepAll(c, "[value]");
        const row = rows.find((r) => r !== c && r.getAttribute("value") === v && (text(r) || optionText(r)));
        return row ? text(row) || optionText(row) : v;
      }
    }
    return "";
  };
  // An option's words: its own, or, for a row drawn inside a component that gets its text from outside, the component's.
  const optionText = (o) => text(o) || (o.getRootNode() instanceof ShadowRoot ? text(o.getRootNode().host) : "");
  // Only a dropdown's own frame counts: a looser match would land clicks on some unrelated wrapper.
  const control = (el) => {
    if (el.getAttribute("role") !== "combobox") return el;
    const frame = el.closest('[class*="select__control"], [class$="-control"]');
    if (frame) return frame;
    // A search box that is only drawn while its list is open: the closed dropdown around it is what gets clicked.
    const r = el.getBoundingClientRect();
    return (r.width === 0 || r.height === 0) && el.closest('[data-testid="select-controller"]') ? el.closest('[data-testid="select-controller"]') : el;
  };
  // The list a picker opens: named by aria-controls or aria-owns, or by the menu id a button carries (BambooHR).
  const listRootOf = (el) => {
    const listId = el.getAttribute("aria-controls") || el.getAttribute("aria-owns") || el.getAttribute("data-menu-id");
    return listId ? document.getElementById(listId) : null;
  };
  // Workday's search-and-pick box: a search input, the list of what is picked, and a list drawn elsewhere on the page.
  const PROMPT = '[data-automation-id="multiSelectContainer"]';
  const outermost = (rows) => rows.filter((r) => !rows.some((o) => o !== r && o.contains(r)));
  const pickedIn = (prompt) => outermost([...prompt.querySelectorAll('[data-automation-id="selectedItemList"] [role=option], [data-automation-id="selectedItem"]')]).map(text).filter(Boolean).join(", ");
  const optionEls = (sel) => {
    const el = q(sel);
    if (!el) return [];
    const prompt = el.closest(PROMPT);
    // Its open list is drawn apart from the box. What is already picked, in this box or another, is not on offer.
    if (prompt) return [...document.querySelectorAll('[data-automation-id="activeListContainer"] [role=option]')].filter((o) => visible(o) && !o.closest(PROMPT));
    let root = listRootOf(el);
    if (!root) {
      const wrap = el.closest('[class*="container"], [class*="select"], [class*="field"], [class*="question"]');
      root = wrap ? wrap.querySelector('[role=listbox], [class*="menu"]') : null;
    }
    if (!root) {
      // A plain input with a suggestion list beside it: its rows are the options.
      const box = el.parentElement && el.parentElement.querySelector('[class*="dropdown-results" i], [class*="autocomplete" i] ul, [class*="typeahead" i] ul, [class*="suggestions" i]');
      if (box) return [...box.children].filter(visible);
    }
    if (!root) {
      // A list the page draws from a <datalist> beside the input.
      const list = el.parentElement && el.parentElement.querySelector("datalist, [role=listbox]");
      if (list) return [...list.querySelectorAll("option, [role=option]")].filter(visible);
    }
    if (!root && el.getAttribute("aria-expanded") !== "true") return [];
    const rowSel = root && root.tagName === "DATALIST" ? "option, [role=option]" : "[role=option], [role=menuitem]";
    let all = root ? [...root.querySelectorAll(rowSel)] : [...document.querySelectorAll("[role=option]")].filter((o) => !o.closest(".iti") && !o.closest(PROMPT));
    // A list of web components has its rows in their shadow roots, not under the list itself.
    if (root && !all.length) all = deepAll(root, rowSel);
    return all.filter(visible);
  };
  // Dropdown components keep their option list and their select handler on their own props.
  // Reading them is instant and needs no clicking. Two shapes are known:
  //   "select": react-select (Greenhouse). options + selectOption, and loadOptions when the list is lazy.
  //   "search": a search box with results (Ashby schools and locations). onSearch + results + onSelect.
  // For anything else these return null and the runner opens the dropdown with real clicks.
  const adapter = (el) => {
    const key = el && Object.keys(el).find((k) => k.startsWith("__reactFiber$"));
    let f = key ? el[key] : null;
    if (!f) return null;
    // The node may hold the previous render's fiber; the live tree is the one its root points at.
    let top = f;
    while (top.return) top = top.return;
    if (top.stateNode && top.stateNode.current && top.stateNode.current !== top && f.alternate) f = f.alternate;
    for (let i = 0; f && i < 12; i++, f = f.return) {
      const p = f.memoizedProps;
      if (!p) continue;
      if (typeof p.selectOption === "function" && Array.isArray(p.options)) return { shape: "select", p };
      if (typeof p.onSelect === "function" && typeof p.onSearch === "function") return { shape: "search", p };
    }
    return null;
  };
  const loaded = {};
  const flat = (options) => options.flatMap((o) => (o && Array.isArray(o.options) ? o.options : [o]));
  const labelOf = (a, o) => {
    const get = a.shape === "select" && a.p.selectProps && a.p.selectProps.getOptionLabel;
    const l = typeof get === "function" ? get(o) : o.label;
    return String(typeof l === "string" || typeof l === "number" ? l : o.label ?? o.name ?? o.placeName ?? o.title ?? o.value ?? "").replace(/\s+/g, " ").trim();
  };
  const optionsOf = (a) => (a.shape === "select" ? flat(a.p.options) : a.p.results || []);
  // Workday's Work Experience and Education sections. Add draws a block of boxes on the page, headed
  // "Work Experience 1", "Education 2". Blocks and boxes are found by their words and by Workday's own
  // names (data-automation-id, and the id that ends in the box's name, "workExperience-12--jobTitle").
  const WD_SECTION = { experience: /^work experience$/i, education: /^education$/i };
  const WD_BLOCK = { experience: /^work experience \d+$/i, education: /^education \d+$/i };
  const WD_PARTS = {
    experience: [
      ["title", /jobtitle$/i, /^job title/i],
      ["company", /company(name)?$/i, /^company/i],
      ["location", /location$/i, /^location/i],
      ["current", /currentlyworkhere$/i, /currently work here/i],
      ["from", /startdate$/i, /^from\b/i],
      ["to", /enddate$/i, /^to\b/i],
      ["description", /(roledescription|description)$/i, /description/i],
    ],
    education: [
      ["school", /(schoolname|school)$/i, /school|university|institution/i],
      ["degree", /degree$/i, /^degree/i],
      ["field", /fieldofstudy$/i, /field of study|major/i],
      ["gpa", /(gradeaverage|gpa)$/i, /overall result|gpa|grade average/i],
      ["from", /(firstyearattended|startdate)$/i, /^from\b/i],
      ["to", /(lastyearattended|enddate)$/i, /^to\b/i],
    ],
  };
  const wdClean = (s) => (s || "").replace(/[*✱]/g, " ").replace(/\(optional\)/gi, " ").replace(/\s+/g, " ").trim();
  const HEADING = "h2, h3, h4, h5, legend, [role=heading]";
  const wdName = (g) => {
    const ids = (g.getAttribute("aria-labelledby") || "").split(/\s+/).filter(Boolean);
    const by = ids.map((i) => document.getElementById(i)).filter(Boolean).map(text).join(" ");
    return wdClean(by || g.getAttribute("aria-label") || text(g.querySelector(":scope > legend, :scope > h3, :scope > h4, :scope > div > h3, :scope > div > h4")));
  };
  const holdsBoxes = (el) => !!el.querySelector("input:not([type=hidden]), textarea, button[aria-haspopup]");
  const wdBlocks = (section) => {
    const named = [...document.querySelectorAll("[role=group], fieldset, section, [data-automation-id]")].filter((g) => visible(g) && holdsBoxes(g) && WD_BLOCK[section].test(wdName(g)));
    let blocks = named.filter((g) => !named.some((o) => o !== g && g.contains(o)));
    if (!blocks.length) {
      // No group carries the name: the block is the smallest box around its heading that holds boxes and no other block's heading.
      const heads = [...document.querySelectorAll(HEADING)].filter((h) => visible(h) && (WD_BLOCK.experience.test(wdClean(text(h))) || WD_BLOCK.education.test(wdClean(text(h)))));
      blocks = heads
        .filter((h) => WD_BLOCK[section].test(wdClean(text(h))))
        .map((h) => {
          let c = h.parentElement;
          while (c && !holdsBoxes(c)) c = c.parentElement;
          return c && !heads.some((o) => o !== h && c.contains(o)) ? c : null;
        })
        .filter(Boolean);
    }
    return blocks;
  };
  const inAnyBlock = (el) => [...wdBlocks("experience"), ...wdBlocks("education")].some((b) => b.contains(el));
  // A selector that finds this one element again: its id when the id is unique, else a path from the nearest ancestor that has one.
  const selOf = (el) => {
    const unique = (s) => { try { return document.querySelectorAll(s).length === 1; } catch { return false; } };
    if (el.id && unique(`#${CSS.escape(el.id)}`)) return `#${CSS.escape(el.id)}`;
    const steps = [];
    for (let n = el; n && n !== document.documentElement; n = n.parentElement) {
      if (n !== el && n.id && unique(`#${CSS.escape(n.id)}`)) return `#${CSS.escape(n.id)} > ${steps.join(" > ")}`;
      const same = n.parentElement ? [...n.parentElement.children].filter((c) => c.tagName === n.tagName) : [n];
      steps.unshift(`${n.tagName.toLowerCase()}:nth-of-type(${same.indexOf(n) + 1})`);
    }
    return `html > ${steps.join(" > ")}`;
  };
  // The section an Add button belongs to: the first heading above it, in the nearest box around it that has one outside every block.
  const sectionOfButton = (b) => {
    for (let c = b.parentElement, i = 0; c && i < 8; c = c.parentElement, i++) {
      const heads = [...c.querySelectorAll(HEADING + ", label")].filter((h) => !inAnyBlock(h) && h.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
      const h = heads[heads.length - 1];
      if (!h) continue;
      const t = wdClean(text(h));
      if (WD_SECTION.experience.test(t)) return "experience";
      if (WD_SECTION.education.test(t)) return "education";
      return null;
    }
    return null;
  };
  const wdAddButton = (section) => {
    const say = section === "experience" ? /work experience/i : /education/i;
    const buttons = [...document.querySelectorAll("button, [role=button]")].filter((b) => visible(b) && !inAnyBlock(b));
    const adds = buttons.filter((b) => /^add(\s+another)?(\s+(work experience|education))?$/i.test(wdClean(text(b))) || /^add(\s+another)?\s+(work experience|education)/i.test(b.getAttribute("aria-label") || ""));
    return adds.find((b) => say.test(b.getAttribute("aria-label") || "")) || adds.find((b) => sectionOfButton(b) === section) || null;
  };
  // The boxes of one block, by the part each one is: { title: { sel, kind, required }, from: { month, year, kind: "date" }, ... }.
  const wdParts = (section, index) => {
    const block = wdBlocks(section)[index];
    if (!block) return null;
    const boxes = [...block.querySelectorAll('[data-automation-id^="formField"]')];
    const fields = (boxes.length ? boxes : [...block.querySelectorAll("label, legend")].map((l) => l.parentElement)).map((box) => {
      const lab = box.querySelector("label, legend");
      const ctl = box.querySelector("input:not([type=hidden]), textarea, button[aria-haspopup], select");
      const key = (box.getAttribute("data-automation-id") || "").replace(/^formField-?/, "") || (ctl && ctl.id ? ctl.id.split("--").pop() : "");
      const raw = text(lab);
      return { box, key, label: wdClean(raw), required: /[*✱]/.test(raw) || !!box.querySelector('[aria-required="true"], [required]') };
    });
    const out = {};
    for (const [part, keyRe, labelRe] of WD_PARTS[section]) {
      const f = fields.find((x) => x.key && keyRe.test(x.key)) || fields.find((x) => labelRe.test(x.label));
      if (!f) continue;
      const b = f.box;
      if (part === "current") {
        const c = b.querySelector("input[type=checkbox]");
        if (c) out[part] = { sel: selOf(c), kind: "checkbox", required: false };
        continue;
      }
      if (part === "from" || part === "to") {
        const month = b.querySelector('input[id*="Month" i], input[data-automation-id*="Month" i], input[aria-label*="month" i]');
        const year = b.querySelector('input[id*="Year" i], input[data-automation-id*="Year" i], input[aria-label*="year" i]');
        if (year) out[part] = { kind: "date", month: month ? selOf(month) : null, year: selOf(year), required: f.required };
        continue;
      }
      const prompt = b.querySelector(`${PROMPT} input`);
      const button = b.querySelector("button[aria-haspopup]");
      const box = b.querySelector("textarea") || b.querySelector("input:not([type=hidden]):not([type=checkbox]):not([type=radio])");
      const ctl = prompt || button || box;
      if (ctl) out[part] = { sel: selOf(ctl), kind: prompt || button ? "combobox" : ctl.tagName === "TEXTAREA" ? "textarea" : "text", required: f.required };
    }
    return out;
  };
  window.__awj = {
    /** Option labels straight from the component, or null when the control is not one of the known shapes. */
    reactOptions(sel) {
      const a = adapter(q(sel));
      return a ? optionsOf(a).map((o) => labelOf(a, o)) : null;
    },
    /** Starts a search in a search-as-you-type dropdown without touching the keyboard. */
    reactSearch(sel, typed) {
      const a = adapter(q(sel));
      if (!a) return false;
      if (a.shape === "search") {
        a.p.onSearch(typed);
        return true;
      }
      const onInput = a.p.selectProps && a.p.selectProps.onInputChange;
      if (typeof onInput !== "function") return false;
      onInput(typed, { action: "input-change", prevInputValue: "" });
      if (!typed && typeof a.p.selectProps.onMenuClose === "function") a.p.selectProps.onMenuClose();
      return true;
    },
    /** Opens or closes a react-select's menu through its own handlers, which is what makes a lazy list load. */
    reactMenu(sel, open) {
      const a = adapter(q(sel));
      const fn = a && a.shape === "select" && a.p.selectProps && (open ? a.p.selectProps.onMenuOpen : a.p.selectProps.onMenuClose);
      if (typeof fn !== "function") return false;
      fn();
      return true;
    },
    /**
     * Asks a paginated or lazy select for its options through its own loader, with a search text.
     * Returns the labels, or null when the control has no loader. The option objects are kept for reactSelect.
     */
    async reactLoad(sel, search) {
      const a = adapter(q(sel));
      const load = a && a.shape === "select" && a.p.selectProps && a.p.selectProps.loadOptions;
      if (typeof load !== "function") return null;
      const res = await load(search, [], a.p.selectProps.additional);
      const options = flat(Array.isArray(res) ? res : (res && res.options) || []);
      loaded[sel] = options;
      return options.map((o) => labelOf(a, o));
    },
    reactSelect(sel, label) {
      const a = adapter(q(sel));
      if (!a) return false;
      const o = optionsOf(a).find((x) => labelOf(a, x) === label) || (loaded[sel] || []).find((x) => labelOf(a, x) === label);
      if (!o) return false;
      if (a.shape === "search") {
        a.p.onSelect(o);
        return true;
      }
      a.p.selectOption(o);
      if (a.p.selectProps && typeof a.p.selectProps.onMenuClose === "function") a.p.selectProps.onMenuClose();
      return true;
    },
    /** Centre of the control to click, after scrolling it into view. */
    point(sel) {
      const el = q(sel);
      return el && visible(control(el)) ? center(control(el)) : { x: 0, y: 0, ok: false };
    },
    /**
     * "on" for a control that can take a value, "off" for one the form has hidden or disabled
     * (usually because of another answer), "missing" when the selector no longer finds anything.
     */
    state(sel) {
      const el = q(sel);
      if (!el) return "missing";
      // A box drawn by its label counts as there when the label is.
      const label = (el.type === "radio" || el.type === "checkbox") && (el.closest("label") || (el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`)) || el.closest("[role=checkbox]"));
      // A select drawn by select2 counts as there when the box beside it is.
      const select2 = el.tagName === "SELECT" && /select2-hidden/.test(el.className) && el.nextElementSibling;
      return !el.disabled && (el.type === "file" || visible(el) || visible(control(el)) || (label && visible(label)) || (select2 && visible(select2))) ? "on" : "off";
    },
    /** True when keyboard input would land in this control right now. */
    /**
     * True when the keyboard is in this control and typed text would go there. Typed text goes to the
     * page's text cursor, which stays in the last box typed into while a button has the focus, so a
     * focus that is not in a box that takes text does not count.
     */
    hasFocus(sel) {
      const el = q(sel);
      if (!el) return false;
      // A menu that opened with its own search box took the keyboard on purpose: typing goes to the list.
      const list = listRootOf(el);
      const on = activeEl();
      const takesText = !!on && (on.isContentEditable || on.tagName === "TEXTAREA" || (on.tagName === "INPUT" && !/^(checkbox|radio|button|submit|reset|file|image|range|color|hidden)$/i.test(on.type)));
      return takesText && (on === el || el.contains(on) || (!!list && list.contains(on)));
    },
    /** Puts the keyboard in a text box. False for anything that is not one, or that would not take it. */
    focus(sel) {
      const el = q(sel);
      if (!el || (el.tagName !== "INPUT" && el.tagName !== "TEXTAREA")) return false;
      el.focus();
      return activeEl() === el;
    },
    selectAll() {
      const a = activeEl();
      if (a && typeof a.select === "function") a.select();
    },
    options(sel) {
      return optionEls(sel).map(optionText);
    },
    /** Why a control that is in the page cannot be seen, and any dialog lying over the page, for the trace. No value is read. */
    whyHidden(sel) {
      const el = q(sel);
      const line = (n) => [n.tagName.toLowerCase(), n.getAttribute("role") || "", n.getAttribute("data-automation-id") || "", n.id ? `#${n.id}` : ""].filter(Boolean).join(" ");
      const dialogs = [...document.querySelectorAll('[role=dialog], [role=alertdialog], [aria-modal="true"], [data-automation-id*="popup" i]')].filter(visible).slice(0, 2).map((n) => `${line(n)}: "${text(n).slice(0, 160)}"`);
      let why = "not in the page";
      if (el) {
        why = "seen";
        for (let n = el; n && n !== document.documentElement; n = n.parentElement) {
          const st = getComputedStyle(n);
          const r = n.getBoundingClientRect();
          // A box that only groups its children (display: contents) has no size of its own and hides nothing.
          if (st.display === "none" || st.visibility === "hidden" || (st.display !== "contents" && (r.width === 0 || r.height === 0))) why = `hidden at ${line(n)} (display ${st.display}, visibility ${st.visibility}, ${Math.round(r.width)}x${Math.round(r.height)})`;
        }
      }
      return `${why}${dialogs.length ? `; over the page: ${dialogs.join(" | ")}` : ""}; url ${location.pathname.slice(-60)}`;
    },
    /**
     * Presses one option of an open Workday list from script, on the option itself. A real click goes
     * to a point, and Workday's long lists move under the pointer between the press and the release,
     * so the row beside the wanted one is taken. False when this is not such a list: the runner then
     * clicks as it does everywhere else. What the list shows afterwards is read back either way.
     */
    /** Scrolls an open list to the option with these words. False when the list has no such option. */
    revealOption(sel, label) {
      const o = optionEls(sel).find((x) => optionText(x) === label);
      if (!o) return false;
      o.scrollIntoView({ block: "nearest", behavior: "instant" });
      return true;
    },
    pressOption(sel, label) {
      if (!document.querySelector('[data-automation-id="applyFlowPage"]')) return false;
      const row = optionEls(sel).find((x) => text(x) === label);
      // A plain list row, or the row of a search-and-pick list, whose own choice sits inside it.
      const inPrompt = !!row && !!row.closest('[data-automation-id="activeListContainer"]');
      if (!row || (row.tagName !== "LI" && !inPrompt)) return false;
      const o = inPrompt ? row.querySelector('[data-automation-id="promptLeafNode"]') || row : row;
      o.scrollIntoView({ block: "nearest", behavior: "instant" });
      const r = o.getBoundingClientRect();
      const at = { bubbles: true, cancelable: true, view: window, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 0 };
      o.dispatchEvent(new MouseEvent("mousedown", at));
      o.dispatchEvent(new MouseEvent("mouseup", at));
      o.click();
      return true;
    },
    /** Moves an open list one screen further down, for a list that only draws the rows in view. False when it is at its end, or does not scroll. */
    scrollOptions(sel) {
      const last = optionEls(sel).pop();
      for (let n = last ? last.parentElement : null; n && n !== document.body; n = n.parentElement) {
        if (n.scrollHeight > n.clientHeight + 4) {
          const before = n.scrollTop;
          n.scrollTop = before + Math.max(40, Math.floor(n.clientHeight * 0.8));
          return n.scrollTop > before;
        }
      }
      return false;
    },
    /**
     * Where the delete button of a second copy of an attached file is, on a form that keeps every
     * upload it was given (Workday keeps them across visits). Not ok when the file is there once.
     */
    extraCopy(name) {
      const items = [...document.querySelectorAll('[data-automation-id="file-upload-item"]')].filter((i) => visible(i) && text(i).includes(name));
      const button = items.length > 1 ? items[items.length - 1].querySelector('[data-automation-id="delete-file"], button[aria-label*="delete" i], button[aria-label*="remove" i]') : null;
      return button && visible(button) ? center(button) : { x: 0, y: 0, ok: false };
    },
    /**
     * Where to click to take off one picked item of a search-and-pick box that is none of the wanted ones:
     * a whole list typed in as one item on an earlier visit, say. Not ok when every picked item is wanted.
     */
    stalePill(sel, wanted) {
      const el = q(sel);
      const prompt = el && el.closest(PROMPT);
      if (!prompt) return { x: 0, y: 0, ok: false };
      const names = wanted.map((w) => w.toLowerCase().trim()).filter(Boolean);
      const isWanted = (t) => !t.includes(",") && names.some((w) => t === w || (t.startsWith(w) && /^(\.[a-z]{1,4}$| \()/.test(t.slice(w.length))));
      const pill = [...prompt.querySelectorAll('[data-automation-id="selectedItem"]')].find((p) => visible(p) && !isWanted(text(p).toLowerCase()));
      const charm = pill ? pill.querySelector('[data-automation-id="DELETE_charm"]') : null;
      return charm && visible(charm) ? center(charm) : { x: 0, y: 0, ok: false };
    },
    /** True for a box that only searches once Enter is pressed (Workday's search-and-pick box). */
    searchesOnEnter(sel) {
      const el = q(sel);
      return !!el && !!el.closest(PROMPT);
    },
    /**
     * The shape of a control and of any list open on the page, for the trace of a value that did
     * not land: tags, roles and the site's own names for its parts. No value of any box is read.
     */
    sketch(sel) {
      const el = q(sel);
      if (!el) return "not on the page";
      const line = (n) => {
        const bits = [n.tagName.toLowerCase()];
        for (const a of ["role", "data-automation-id", "data-uxi-widget-type", "aria-haspopup", "aria-expanded", "aria-controls", "aria-checked", "aria-selected"]) if (n.hasAttribute(a)) bits.push(`${a}=${n.getAttribute(a)}`);
        return bits.join(" ");
      };
      const named = (root, most) => [root, ...root.querySelectorAll("[role], [data-automation-id]")].filter(visible).slice(0, most).map((n) => `${line(n)}${n.matches("[role=option], [data-automation-id^=prompt], [data-automation-id=menuItem]") ? ` "${text(n).slice(0, 40)}"` : ""}`);
      let box = el;
      for (let i = 0; i < 3 && box.parentElement && !box.matches("[data-automation-id^=formField]"); i++) box = box.parentElement;
      const lists = [...document.querySelectorAll('[role=listbox], [data-automation-id="activeListContainer"], [data-automation-widget="wd-popup"], [data-automation-id*="popup" i]')].filter((n) => visible(n) && !box.contains(n));
      return [`control: ${named(box, 20).join(" > ")}`, ...outermost(lists).slice(0, 2).map((l) => `open list: ${named(l, 30).join(" > ")}`)].join(" || ");
    },
    optionPoint(sel, label) {
      const o = optionEls(sel).find((x) => optionText(x) === label);
      if (!o) return { x: 0, y: 0, ok: false };
      const p = center(o);
      // A list still moving under the pointer would take the click on the row beside this one. The point counts only when this row is what lies under it.
      const under = p.ok ? fromPoint(p.x, p.y) : null;
      return { ...p, ok: !!under && (o.contains(under) || under.contains(o) || withinComposed(o, under) || withinComposed(under, o)) };
    },
    /**
     * The calendar that belongs to a date box, as the runner needs it to click through: whether it
     * is open, the month it shows, where its two arrows are, and where each day of that month is.
     */
    calendar(sel) {
      const closed = { open: false, heading: "", prev: { x: 0, y: 0, ok: false }, next: { x: 0, y: 0, ok: false }, days: [] };
      const el = q(sel);
      if (!el) return closed;
      const PICKER = '[class*="date-picker" i], [class*="datepicker" i], [class*="calendar" i], [role=dialog], [role=grid]';
      const item = el.closest("[variant], [class*=form-item i], [class*=field i]") || el.parentElement;
      // The pop-up sits in the field itself, or the page draws it at the end of the document.
      const isDay = (n) => /^\d{1,2}$/.test(text(n));
      // A calendar is whatever holds a week or more of day numbers. A calendar icon matches the same words and holds none.
      const holdsDays = (p) => p instanceof HTMLElement && visible(p) && [...p.querySelectorAll("button, td, [role=gridcell]")].filter((n) => visible(n) && isDay(n)).length >= 7;
      const near = item ? [...item.querySelectorAll(PICKER)].filter(holdsDays) : [];
      const anywhere = near.length ? near : [...document.querySelectorAll(PICKER)].filter(holdsDays);
      const pop = anywhere.find((p) => !anywhere.some((o) => o !== p && o.contains(p)));
      if (!pop) return closed;
      const MONTH = /(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?[\s,]+\d{4}|\d{4}[\s,]+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i;
      const OUTSIDE = /not-this-month|outside|other-month|adjacent|prev-month|next-month|disabled|muted/i;
      const cells = [...pop.querySelectorAll('button, td, [role=gridcell], [class*="day" i]')].filter((n) => visible(n) && isDay(n) && !n.querySelector('button, td, [role=gridcell]'));
      const days = cells.filter((n) => !OUTSIDE.test(String(n.getAttribute("class") || "")) && n.getAttribute("aria-disabled") !== "true" && !n.disabled);
      if (!cells.length) return closed;
      const first = cells[0];
      const headingEl = [...pop.querySelectorAll("*")].find((n) => n.children.length === 0 && MONTH.test(text(n)) && text(n).length < 30 && (n.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING));
      // Pickers with a month list and a year box have no single heading: their header's text is read whole.
      const selects = [...pop.querySelectorAll("select")].filter(visible).map((s2) => text(s2.selectedOptions[0]));
      const yearBox = [...pop.querySelectorAll('input[type=number], input[class*="year" i]')].filter(visible).map((i) => i.value);
      const heading = headingEl ? text(headingEl) : [...selects, ...yearBox].join(" ");
      // The arrows are the buttons above the days that are not days. By name when they are named, else first and last.
      const arrows = [...pop.querySelectorAll('button, [role=button], a, [class*="nav" i], [class*="arrow" i]')].filter((n) => visible(n) && !isDay(n) && !cells.includes(n) && (n.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING));
      const named = (re) => arrows.find((n) => re.test(`${n.getAttribute("aria-label") || ""} ${n.getAttribute("class") || ""} ${n.title || ""}`));
      const prev = named(/prev|back|earlier|left/i) || arrows[0];
      const next = named(/next|forward|later|right/i) || arrows[arrows.length - 1];
      // The pop-up is brought into view once, and every point is then read without scrolling again:
      // points read at different scroll positions would not belong to the same picture.
      pop.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
      const at = (n) => {
        if (!n) return { x: 0, y: 0, ok: false };
        const r = n.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2, ok: r.width > 0 && r.height > 0 && r.top >= 0 && r.bottom <= window.innerHeight };
      };
      return { open: true, heading, prev: at(prev), next: prev === next ? { x: 0, y: 0, ok: false } : at(next), days: days.map((n) => ({ day: Number(text(n)), ...at(n) })).filter((d) => d.ok) };
    },
    /** Centre of one choice in a button group or a drawn radio row, for a real click. */
    groupOptionPoint(sel, label) {
      const el = q(sel);
      if (!el) return { x: 0, y: 0, ok: false };
      const want = label.toLowerCase().trim();
      const o = [...el.querySelectorAll("button, [role=radio], [role=option], label")].find((x) => visible(x) && text(x).toLowerCase() === want);
      return o ? center(o) : { x: 0, y: 0, ok: false };
    },
    /** What the control shows as its current value. */
    shown(sel) {
      const el = q(sel);
      if (!el) return "";
      if (el.type === "checkbox" || el.type === "radio") {
        if (el.type === "radio" && el.name) {
          const on = [...document.querySelectorAll(`input[type=radio][name="${attr(el.name)}"]`)].find((r) => r.checked);
          return on ? text(on.closest("label") || (on.id && document.querySelector(`label[for="${CSS.escape(on.id)}"]`)) || on.parentElement) || on.value : "";
        }
        return el.checked ? "checked" : "";
      }
      if (el.type === "file") {
        const wrap = el.closest('[class*="field"], [class*="upload"], [class*="file"], fieldset, div');
        return el.files && el.files.length ? el.files[0].name : /\.pdf/i.test(text(wrap)) ? text(wrap).slice(0, 80) : "";
      }
      if (el.tagName === "SELECT") return el.selectedOptions[0] && el.value !== "" ? text(el.selectedOptions[0]) : "";
      // A search-and-pick box shows what is picked beside a search input that stays empty.
      if (el.closest(PROMPT)) return pickedIn(el.closest(PROMPT));
      if (el.tagName !== "INPUT" && el.tagName !== "TEXTAREA" && (el.getAttribute("role") === "combobox" || el.hasAttribute("aria-haspopup"))) {
        // A dropdown drawn without an input shows its value as its own text, or a placeholder when empty.
        const t = text(el);
        if (!t) return componentChoice(el);
        return /^[-–—\s]*(select|select\.\.\.|select an option|select one|choose|search|please select)?[-–—\s]*$/i.test(t) ? "" : t;
      }
      if (el.tagName !== "INPUT" && el.tagName !== "TEXTAREA") {
        // A button group: the pressed button's text.
        const on = [...el.querySelectorAll("button, [role=radio], [role=option]")].find((b) => b.getAttribute("aria-pressed") === "true" || b.getAttribute("aria-checked") === "true" || /selected|active|checked/i.test(b.className) || b.dataset.state === "on" || b.dataset.state === "checked");
        return on ? text(on) : "";
      }
      if (el.getAttribute("role") === "combobox" || el.getAttribute("aria-autocomplete") === "list") {
        const a = adapter(el);
        if (a && a.shape === "select" && typeof a.p.getValue === "function") return a.p.getValue().map((o) => labelOf(a, o)).join(", ");
        if (a && a.shape === "search") return a.p.selectedItemText || el.value || "";
        // Selectize keeps the picks as items beside an input that stays empty.
        const selectize = el.closest(".selectize-input");
        if (selectize) return [...selectize.querySelectorAll(".item")].map(text).join(", ") || el.value || "";
        const c = control(el);
        const single = c.querySelector('[class*="single-value"], [class*="singleValue"]');
        const multi = [...c.querySelectorAll('[class*="multi-value__label"], [class*="multiValue"]')].map(text).join(", ");
        return single ? text(single) : multi || el.value || "";
      }
      return el.value || "";
    },
    /** True when the page shows this file name, which is how an accepted upload looks once the input is replaced. */
    showsFile(name) {
      if ((document.body.innerText || "").includes(name) || [...document.querySelectorAll("input[type=file]")].some((i) => i.files && [...i.files].some((f) => f.name === name))) return true;
      // A form built from web components shows the file name inside one: as a label on its delete button, or as the text of a chip.
      const quoted = attr(name);
      return !!document.querySelector(`[aria-label*="${quoted}"]`) || [...document.querySelectorAll("span, p, li, a")].some((e) => e.children.length === 0 && (e.textContent || "").trim() === name);
    },
    /**
     * A form's own "Experience" and "Education" sections (SmartRecruiters): entries added one at a time with an Add
     * button, each a small form of its own with a Save button. These read where to click and what an entry holds.
     * `section` is "experience" or "education"; `part` names one control of the open entry.
     */
    entryOpen(section) {
      return !!entryForm(section);
    },
    entryAddPoint(section) {
      const host = deepFind(document, entryTags[section].section)[0];
      const add = host && deepFind(host, "spl-button, button").find((b) => /^\s*add\s*$/i.test(b.textContent || "") && visible(b));
      return add ? center(add) : { x: 0, y: 0, ok: false };
    },
    entryPartPoint(section, part) {
      const el = entryPart(section, part);
      return el && visible(el) ? center(el) : { x: 0, y: 0, ok: false };
    },
    /** Selects what a box of the open entry holds, so what is typed next replaces it. */
    entrySelect(section, part) {
      const el = entryPart(section, part);
      if (el && el.select) el.select();
      return !!el;
    },
    /** The suggestion under a box of the open entry whose words are exactly `want`. */
    entryOptionPoint(section, part, want) {
      const host = deepFind(entryForm(section) || document, entryTags[section].parts[part])[0];
      const norm = (s) => (s || "").replace(/\s+/g, " ").trim().toLowerCase();
      const hit = host && deepFind(host, "spl-select-option, spl-dropdown-item, [role=option]").find((o) => visible(o) && norm(o.textContent) === norm(want));
      return hit ? center(hit) : { x: 0, y: 0, ok: false };
    },
    entryValues(section) {
      const form = entryForm(section);
      if (!form) return null;
      const out = {};
      for (const part of Object.keys(entryTags[section].parts)) {
        const el = entryPart(section, part);
        out[part] = el ? (el.type === "checkbox" ? String(el.checked) : el.value || "") : null;
      }
      return out;
    },
    /** What the open entry says is wrong with it, in the board's words. */
    entryErrors(section) {
      const form = entryForm(section);
      return form ? [...new Set(deepFind(form, '[class*="error" i], [role=alert]').map((e) => text(e)).filter((t) => t && t.length < 120))].slice(0, 5) : [];
    },
    /** The words of each saved entry of a section. */
    entryCards(section) {
      // An entry being edited is drawn inside its card; only the saved ones count.
      return deepFind(document, entryTags[section].card)
        .filter((c) => !deepFind(c, entryTags[section].form).length)
        .map((c) => (c.textContent || "").replace(/\s+/g, " ").trim())
        .filter(Boolean);
    },
    /**
     * Workday's Work Experience and Education sections: a section has an Add button, and each entry is a block of
     * boxes drawn on the page. `section` is "experience" or "education"; `index` counts the blocks from 0.
     */
    wdSection(section) {
      const add = wdAddButton(section);
      return { blocks: wdBlocks(section).length, add: add ? center(add) : { x: 0, y: 0, ok: false } };
    },
    wdParts(section, index) {
      return wdParts(section, index);
    },
    /** The Delete button of one block, which takes the block off the form. */
    wdDeletePoint(section, index) {
      const block = wdBlocks(section)[index];
      if (!block) return { x: 0, y: 0, ok: false };
      // The heading the block is named by may sit just outside it, with the Delete button beside it.
      const ids = (block.getAttribute("aria-labelledby") || "").split(/\s+/).filter(Boolean);
      const head = ids.map((i) => document.getElementById(i)).find(Boolean);
      const near = [block, head && head.parentElement].filter(Boolean);
      const b = near.flatMap((n) => [...n.querySelectorAll("button, [role=button]")]).find((x) => visible(x) && (/^delete\b/i.test(wdClean(text(x))) || /^delete\b/i.test(x.getAttribute("aria-label") || "")));
      return b ? center(b) : { x: 0, y: 0, ok: false };
    },
    /** What a month or year box of a date holds: its value, or the number it reports to a screen reader. */
    wdDatePart(sel) {
      const el = q(sel);
      if (!el) return "";
      return (el.value || el.getAttribute("aria-valuenow") || el.getAttribute("aria-valuetext") || "").trim();
    },
    /** True when a control sits inside one of Workday's entry blocks. */
    wdInBlock(sel) {
      const el = q(sel);
      return !!el && inAnyBlock(el);
    },
    blur() {
      const on = activeEl();
      if (on && on !== document.body) on.blur();
    },
    errors() {
      return [...document.querySelectorAll('[aria-invalid="true"], [class*="error" i]')].filter(visible).map(text).filter((t) => t && t.length < 200).slice(0, 20);
    },
    pageText() {
      return document.body ? document.body.innerText : "";
    },
    controlCount() {
      return document.readyState !== "loading" ? document.querySelectorAll("input, select, textarea").length : -1;
    },
    /** What lies over a control at the point a click would land: empty when nothing does, else the words of the thing in the way (a cookie banner, a chat bubble). */
    coveredBy(sel) {
      const el = q(sel);
      if (!el) return "";
      const p = center(el);
      const top = document.elementFromPoint(p.x, p.y);
      if (!top || el.contains(top) || top.contains(el)) return "";
      // Workday lays a clickable sheet over its buttons: the sheet is the button, and a click on it is a click on the control.
      if (top.getAttribute("data-automation-id") === "click_filter" && top.parentElement === el.parentElement) return "";
      let box = top;
      while (box.parentElement && box.parentElement !== document.body && text(box).length < 40) box = box.parentElement;
      return text(box).slice(0, 200) || top.tagName;
    },
    /** Clicks a control from script, for the case where something lies over it and a real click cannot reach it. */
    press(sel) {
      const el = q(sel);
      if (!el) return false;
      el.click();
      return true;
    },
    /**
     * The most private choice on a cookie banner, where one is open: a button that says so, inside a box
     * that talks about cookies or consent. Not ok when there is no banner, so a form's own "Decline" is never pressed.
     */
    cookieDecline(pattern) {
      const re = new RegExp(pattern, "i");
      // A small box around the button that talks about cookies: the banner, not the whole page.
      const inBanner = (x) => {
        for (let n = x.parentElement, i = 0; n && i < 8; n = n.parentElement, i++) {
          const t = text(n);
          if (t.length < 3000 && /cookie|consent/i.test(t)) return true;
        }
        return false;
      };
      const b = [...document.querySelectorAll("a, button, [role=button]")].find((x) => visible(x) && re.test(text(x)) && inBanner(x));
      return b ? center(b) : { x: 0, y: 0, ok: false };
    },
    clickByText(pattern) {
      const re = new RegExp(pattern, "i");
      const b = [...document.querySelectorAll("a, button, [role=button]")].find((x) => visible(x) && re.test(text(x)));
      if (!b) return { x: 0, y: 0, ok: false };
      // Where the button leads, when it is a plain link to another page.
      const a = b.closest("a[href]");
      const href = a && /^https?:/.test(a.href) && a.href.split("#")[0] !== location.href.split("#")[0] ? a.href : undefined;
      return { ...center(b), href };
    },
  };
  return "ok";
})();
