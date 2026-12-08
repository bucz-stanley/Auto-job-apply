/**
 * A scripted stand-in for the "My Experience" page of a Workday application, drawn the way Workday
 * draws it: each section has an Add button (Add Another once it holds an entry), and each entry is a
 * block of boxes on the page headed "Work Experience 1" or "Education 1", with its own Delete button.
 * Box names follow Workday's (data-automation-id="formField-jobTitle", ids ending "--jobTitle"). The
 * month and year boxes take key presses only, as Workday's do, and the month box hands the keyboard to
 * the year box after two digits. Ticking "I currently work here" takes the To date away. The Degree and
 * Field of Study boxes are buttons that open a fixed list. Nothing on it is sent anywhere.
 */

export const DEGREES = ["High School or Equivalent", "Associate's Degree", "Bachelor's Degree", "Master's Degree", "Doctorate (PhD)", "MBA"];
/** The Field of Study list: a fixed one, as on Workday, so a field it does not name has no option. */
export const FIELDS = ["Accounting", "Biology", "Chemistry", "Computing Science", "Physics"];

const SCRIPT = String.raw`
(() => {
  let next = 1;
  const DEGREES = ${JSON.stringify(DEGREES)};
  const FIELDS = ${JSON.stringify(FIELDS)};
  const h = (tag, attrs, ...kids) => {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, v);
    for (const k of kids) el.append(k);
    return el;
  };
  const field = (name, label, control, required) =>
    h("div", { "data-automation-id": "formField-" + name }, h("label", control.id ? { for: control.id } : {}, label + (required ? "*" : "")), control);
  const text = (id, required) => h("input", { id, type: "text", ...(required ? { "aria-required": "true" } : {}) });
  // A date drawn as month and year boxes that read key presses and ignore anything else.
  const date = (id, withMonth, required) => {
    const wrap = h("div", { role: "group", "data-automation-id": "dateInputWrapper" });
    const boxes = [];
    const box = (part, size) => {
      const input = h("input", { id: id + "-dateSection" + part + "-input", role: "spinbutton", "aria-label": part, type: "text", ...(required ? { "aria-required": "true" } : {}) });
      input.addEventListener("beforeinput", (e) => e.preventDefault());
      input.addEventListener("keydown", (e) => {
        if (!/^\d$/.test(e.key)) return;
        e.preventDefault();
        const digits = (input.dataset.typing === "1" ? input.value : "") + e.key;
        input.dataset.typing = "1";
        input.value = digits.slice(-size);
        input.setAttribute("aria-valuenow", String(Number(input.value)));
        if (input.value.length === size) {
          input.dataset.typing = "";
          const after = boxes[boxes.indexOf(input) + 1];
          if (after) after.focus();
        }
      });
      input.addEventListener("focus", () => (input.dataset.typing = ""));
      boxes.push(input);
      wrap.append(input);
    };
    if (withMonth) box("Month", 2);
    box("Year", 4);
    return wrap;
  };
  // A list that opens under its button, as Workday draws its dropdowns.
  const dropdown = (id, required, items) => {
    const button = h("button", { id, type: "button", "aria-haspopup": "listbox", "aria-controls": id + "-list", ...(required ? { "aria-required": "true" } : {}) }, "Select One");
    const list = h("ul", { id: id + "-list", role: "listbox", style: "display:none" });
    for (const d of ["Select One", ...items]) {
      const li = h("li", { role: "option" }, d);
      li.addEventListener("click", () => {
        button.textContent = d;
        list.style.display = "none";
        button.setAttribute("aria-expanded", "false");
      });
      list.append(li);
    }
    button.addEventListener("click", () => {
      const open = list.style.display === "none";
      list.style.display = open ? "block" : "none";
      button.setAttribute("aria-expanded", String(open));
    });
    return h("div", {}, button, list);
  };
  const block = (section, n) => {
    const key = (section === "experience" ? "workExperience-" : "education-") + next++;
    const name = (section === "experience" ? "Work Experience " : "Education ") + n;
    const head = h("h4", { id: key + "-head" }, name);
    const del = h("button", { type: "button", "data-automation-id": "panel-set-delete-button", "aria-label": "Delete " + name }, "Delete");
    const g = h("div", { role: "group", "aria-labelledby": key + "-head" }, head, del);
    if (section === "experience") {
      const current = h("input", { id: key + "--currentlyWorkHere", type: "checkbox" });
      const to = field("endDate", "To", date(key + "--endDate", true, true), true);
      current.addEventListener("change", () => (to.style.display = current.checked ? "none" : ""));
      g.append(
        field("jobTitle", "Job Title", text(key + "--jobTitle", true), true),
        field("companyName", "Company", text(key + "--companyName", true), true),
        field("location", "Location", text(key + "--location"), false),
        field("currentlyWorkHere", "I currently work here", current, false),
        field("startDate", "From", date(key + "--startDate", true, true), true),
        to,
        field("roleDescription", "Role Description", h("textarea", { id: key + "--roleDescription" }), false),
      );
    } else {
      g.append(
        field("schoolName", "School or University", text(key + "--schoolName", true), true),
        field("degree", "Degree", dropdown(key + "--degree", true, DEGREES), true),
        field("fieldOfStudy", "Field of Study", dropdown(key + "--fieldOfStudy", false, FIELDS), false),
        field("gradeAverage", "Overall Result (GPA)", text(key + "--gradeAverage"), false),
        field("firstYearAttended", "From", date(key + "--firstYearAttended", false, false), false),
        field("lastYearAttended", "To (Actual or Expected)", date(key + "--lastYearAttended", false, false), false),
      );
    }
    del.addEventListener("click", () => {
      g.remove();
      renumber(section);
    });
    return g;
  };
  const sections = {};
  const renumber = (section) => {
    const s = sections[section];
    [...s.blocks.children].forEach((g, i) => (g.querySelector("h4").textContent = (section === "experience" ? "Work Experience " : "Education ") + (i + 1)));
    const any = s.blocks.children.length > 0;
    s.add.textContent = any ? "Add Another" : "Add";
    s.add.setAttribute("aria-label", (any ? "Add Another " : "Add ") + (section === "experience" ? "Work Experience" : "Education"));
  };
  for (const [section, title] of [["experience", "Work Experience"], ["education", "Education"]]) {
    const blocks = h("div", {});
    const add = h("button", { type: "button", "data-automation-id": "add-button", "aria-label": "Add " + title }, "Add");
    // Workday takes a moment to draw a new block. A click that only closed a list left open draws nothing (deafAdds).
    add.addEventListener("click", () => Promise.resolve().then(() => {
      if (window.__deafAdds > 0) return void window.__deafAdds--;
      blocks.append(block(section, blocks.children.length + 1));
      renumber(section);
    }));
    sections[section] = { blocks, add };
    document.getElementById(section).append(h("h3", { id: section + "-head" }, title), blocks, add);
  }
})();
`;

/** The page, as one HTML document. `deafAdds` Add clicks draw nothing, as when a list left open takes the click. */
export function experiencePage(opts: { deafAdds?: number } = {}): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>My Experience</title><script>window.__deafAdds = ${opts.deafAdds ?? 0};</script></head><body>
<div data-automation-id="applyFlowPage">
  <h2>My Experience</h2>
  <div role="group" aria-labelledby="experience-head" id="experience"></div>
  <div role="group" aria-labelledby="education-head" id="education"></div>
  <div role="group" aria-labelledby="web-head"><h3 id="web-head">Websites</h3>
    <div data-automation-id="formField-linkedin"><label for="linkedin">LinkedIn</label><input id="linkedin" type="text"></div>
  </div>
  <button type="button" data-automation-id="pageFooterNextButton">Save and Continue</button>
</div>
<script>${SCRIPT}</script>
</body></html>`;
}
