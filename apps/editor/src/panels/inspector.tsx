import { createMemo, createSignal, Show } from "solid-js";
import { render } from "@solidjs/web";
import { Icon, Pane } from "@repo/ui";
import { paneCollapsed, togglePane } from "../splits";
import { confirmDelete } from "../confirm";
import type { EditorState, Selection } from "../state";
import { esc, h } from "../dom";

/**
 * Inspector — Solid-managed. The panel rebuilds when the selection or the
 * model revision changes (same semantics as the previous imperative rebuild);
 * form fields inside a built panel are uncontrolled inputs whose change
 * handlers push ops into the EditorState.
 */
const [selection, setSelection] = createSignal<Selection | null>(null);
const [revision, setRevision] = createSignal(-1);
const [present, setPresent] = createSignal(false);

export function syncInspector(state: EditorState): void {
  setSelection(state.selection ? { ...state.selection } : null);
  setRevision(state.revision);
  setPresent(!!(state.session && state.active));
}

function EmptyInspector() {
  return (
    <div class="inspector-empty fade-in">
      <Icon name="mouse-pointer-2" size={20} class="inspector-empty__icon" />
      <h2 class="inspector-empty__title">Nothing selected</h2>
      <p class="inspector-empty__copy">
        Select an element or relationship on the canvas or in Layers to see its details.
      </p>
    </div>
  );
}

export function mountInspector(root: HTMLElement, state: EditorState): void {
  render(() => {
    const key = createMemo(() => {
      const sel = selection();
      if (!present() || !sel) return null;
      return `${sel.kind}:${sel.id}:${revision()}`;
    });
    return (
      <Pane
        title="Inspector"
        subtitle="Selection details"
        class="inspector-pane editor-pane"
        side="right"
        collapsible
        collapsed={paneCollapsed("--inspector-w")}
        onCollapsedChange={(collapsed) => {
          if (collapsed !== paneCollapsed("--inspector-w")) togglePane("--inspector-w");
        }}
      >
        <Show when={key()} keyed fallback={<EmptyInspector />}>
          {(_key) => buildInspector(state)}
        </Show>
      </Pane>
    );
  }, root);
}

// ---------------------------------------------------------------- builders

interface PropDefLike {
  id: string;
  name: string;
  required?: boolean;
  type: { kind: string; values?: string[]; targetTypeId?: string };
}

function buildInspector(state: EditorState): HTMLElement {
  const sel = state.selection;
  if (!sel || !state.session || !state.active) return h(`<div></div>`);
  const s = state.session;

  if (sel.kind === "relationship") {
    const r = s.relationship(sel.id);
    if (!r) {
      queueMicrotask(() => state.select(null));
      return h(`<div></div>`);
    }
    const rt = state.active.compiled.relOf(r.typeId);
    const src = s.element(r.source);
    const tgt = s.element(r.target);
    const el = h(`<div class="inspector-content fade-in">
      <div class="inspector-head">
        <div class="inspector-head__icon"><i data-lucide="spline" class="w-4 h-4"></i></div>
        <div class="inspector-head__body">
          <h2 class="inspector-head__title">${esc(rt?.name ?? r.typeId)}</h2>
          <div class="inspector-head__chips">
            <span class="chip chip--rel">${esc(r.typeId)}</span>
            ${rt?.symmetric ? '<span class="chip">symmetric</span>' : ""}
          </div>
          <p class="inspector-head__id">${esc(r.id)}</p>
        </div>
      </div>
      <div class="inspector-section">
        <div class="section-label">Endpoints</div>
        <div class="attr-table">
          <button type="button" class="attr-row attr-row--link" data-select="${esc(r.source)}">
            <span class="attr-row__label">Source</span>
            <span class="attr-row__value">${esc(src?.name ?? r.source)}</span>
            <i data-lucide="chevron-right" class="w-3 h-3 attr-row__chev"></i>
          </button>
          <button type="button" class="attr-row attr-row--link" data-select="${esc(r.target)}">
            <span class="attr-row__label">Target</span>
            <span class="attr-row__value">${esc(tgt?.name ?? r.target)}</span>
            <i data-lucide="chevron-right" class="w-3 h-3 attr-row__chev"></i>
          </button>
        </div>
      </div>
      ${
        rt && rt.properties.size > 0
          ? `<div class="inspector-section">
              <div class="section-label">Attributes</div>
              <div id="prop-list" class="attr-table"></div>
            </div>`
          : ""
      }
      <button id="del-rel" class="btn btn-danger inspector-delete">Delete relationship</button>
    </div>`);
    el.querySelector("#del-rel")!.addEventListener("click", () =>
      confirmDelete(
        `Delete this <b>${esc(rt?.name ?? r.typeId)}</b> relationship?<br><span class="text-zinc-500">Undo with Ctrl+Z.</span>`,
        () => state.apply({ type: "disconnect", id: r.id })
      )
    );
    el.querySelectorAll<HTMLElement>("[data-select]").forEach((b) =>
      b.addEventListener("click", () => state.select({ kind: "element", id: b.dataset.select! }))
    );
    const list = el.querySelector("#prop-list");
    if (list && rt) for (const def of rt.properties.values()) list.append(propField(state, r.id, def, "rel"));
    return el;
  }

  const e = s.element(sel.id);
  if (!e) {
    queueMicrotask(() => state.select(null));
    return h(`<div></div>`);
  }
  const t = state.active.compiled.typeOf(e.typeId);
  if (!t) return h(`<div></div>`);

  const root = h(`<div class="inspector-content fade-in">
    <div class="inspector-head">
      <div class="inspector-head__icon"><i data-lucide="shapes" class="w-4 h-4"></i></div>
      <div class="inspector-head__body">
        <h2 class="inspector-head__title">${esc(e.name)}</h2>
        <div class="inspector-head__chips">
          <span class="chip chip--type">${esc(t.name)}</span>
          <span class="chip">${esc(t.categoryId)}</span>
          ${t.abstract ? '<span class="chip chip--warn">abstract</span>' : ""}
        </div>
        <p class="inspector-head__id">${esc(e.id)}</p>
      </div>
    </div>
    <div class="inspector-section">
      <div class="section-label">Attributes</div>
      <div id="prop-list" class="attr-table"></div>
    </div>
    <div class="inspector-section">
      <div class="section-label">Relationships</div>
      <div id="rel-list" class="attr-table"></div>
    </div>
    <button id="del-el" class="btn btn-danger inspector-delete">Delete element</button>
  </div>`);

  root
    .querySelector("#del-el")!
    .addEventListener("click", () =>
      confirmDelete(
        `Delete <b>${esc(e.name)}</b> and its relationships?<br><span class="text-zinc-500">Undo with Ctrl+Z.</span>`,
        () => state.apply({ type: "removeElement", id: e.id })
      )
    );

  const list = root.querySelector("#prop-list")!;
  list.append(
    propField(state, e.id, { id: "name", name: "Name", required: true, type: { kind: "string" } }, "el", e.name)
  );
  for (const def of t.properties.values()) list.append(propField(state, e.id, def, "el"));

  // outgoing / incoming relationships as structured, clickable rows
  const relList = root.querySelector("#rel-list")!;
  const relRow = (r: { id: string; typeId: string }, label: string, other: string, outgoing: boolean) => {
    const rt = state.active!.compiled.relOf(r.typeId);
    const btn = h(`<button type="button" class="attr-row attr-row--link" data-rel="${esc(r.id)}">
      <span class="attr-row__label">${esc(label)}</span>
      <span class="attr-row__value">${esc(rt?.name ?? r.typeId)} ${outgoing ? "→" : "←"} ${esc(other)}</span>
      <i data-lucide="chevron-right" class="w-3 h-3 attr-row__chev"></i>
    </button>`);
    btn.addEventListener("click", () => state.select({ kind: "relationship", id: r.id }));
    return btn;
  };
  const out = s.outgoingOf(e.id);
  const inc = s.incomingOf(e.id);
  if (out.length === 0 && inc.length === 0) {
    relList.append(h(`<p class="inspector-field__hint">No relationships yet — connect with the canvas (C).</p>`));
  }
  for (const r of out) relList.append(relRow(r, "Out", s.element(r.target)?.name ?? r.target, true));
  for (const r of inc) relList.append(relRow(r, "In", s.element(r.source)?.name ?? r.source, false));

  return root;
}

function propField(
  state: EditorState,
  subjectId: string,
  def: PropDefLike,
  subject: "el" | "rel",
  currentName?: string
): HTMLElement {
  const s = state.session!;
  const value = subject === "el" && def.id === "name" ? currentName : s.propertyOf(subjectId, def.id);
  const fieldId = `prop-${subject}-${subjectId}-${def.id}`.replace(/[^A-Za-z0-9_-]/g, "-");
  const row = h(
    `<div class="attr-row">
      <div class="attr-row__head">
        <label class="attr-row__label" for="${esc(fieldId)}">${esc(def.name)}</label>
        <span class="type-chip">${esc(def.type.kind)}</span>
        ${def.required ? '<span class="attr-row__req" title="Required">*</span>' : ""}
      </div>
      ${def.type.kind === "list" ? '<p class="inspector-field__hint">Comma-separated values</p>' : ""}
    </div>`
  );
  const set = (v: unknown) => {
    if (subject === "el" && def.id === "name")
      state.apply({ type: "renameElement", id: subjectId, name: String(v ?? "") });
    else state.apply({ type: "setProperty", elementId: subjectId, propertyId: def.id, value: v });
  };

  if (def.type.kind === "enum") {
    const sel = document.createElement("select");
    sel.className = "field";
    sel.id = fieldId;
    sel.setAttribute("aria-required", String(Boolean(def.required)));
    sel.append(new Option("— unset —", ""));
    for (const v of def.type.values ?? []) sel.append(new Option(v, v));
    sel.value = typeof value === "string" ? value : "";
    sel.addEventListener("change", () => set(sel.value || undefined));
    row.append(sel);
  } else if (def.type.kind === "ref") {
    const sel = document.createElement("select");
    sel.className = "field";
    sel.id = fieldId;
    sel.setAttribute("aria-required", String(Boolean(def.required)));
    sel.append(new Option("— none —", ""));
    if (def.type.targetTypeId) {
      const targetIdx = state.active!.compiled.typeOf(def.type.targetTypeId)?.idx;
      if (targetIdx !== undefined) {
        for (const cand of s.toDocument().elements) {
          const ci = state.active!.compiled.typeOf(cand.typeId)?.idx;
          if (ci !== undefined && state.active!.compiled.isA(ci, targetIdx)) sel.append(new Option(cand.name, cand.id));
        }
      }
    }
    sel.value = typeof value === "string" ? value : "";
    sel.addEventListener("change", () => set(sel.value || undefined));
    row.append(sel);
  } else if (def.type.kind === "boolean") {
    const sel = document.createElement("select");
    sel.className = "field";
    sel.id = fieldId;
    sel.setAttribute("aria-required", String(Boolean(def.required)));
    sel.append(new Option("— unset —", ""), new Option("true", "true"), new Option("false", "false"));
    sel.value = typeof value === "boolean" ? String(value) : "";
    sel.addEventListener("change", () => set(sel.value === "" ? undefined : sel.value === "true"));
    row.append(sel);
  } else {
    const input = document.createElement("input");
    input.className = "field";
    input.id = fieldId;
    input.setAttribute("aria-required", String(Boolean(def.required)));
    input.placeholder = def.type.kind === "number" ? "0" : def.type.kind === "list" ? "a, b, c" : "";
    input.value =
      value === undefined || value === null
        ? ""
        : def.type.kind === "list"
          ? (value as unknown[]).map(String).join(", ")
          : String(value);
    input.addEventListener("change", () => {
      const raw = input.value.trim();
      if (raw === "") return set(undefined);
      if (def.type.kind === "number") {
        const n = Number(raw);
        return set(Number.isFinite(n) ? n : raw);
      }
      if (def.type.kind === "list")
        return set(
          raw
            .split(",")
            .map((x) => x.trim())
            .filter(Boolean)
        );
      set(raw);
    });
    row.append(input);
  }
  return row;
}
