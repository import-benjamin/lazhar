import type { HttpAuth } from "@repo/store";
import { esc, h } from "./dom";
import { refreshIcons } from "./icons";

/**
 * Authentication for HTTP/S3 storage endpoints + the dialogs around it.
 *
 * Two flows:
 * - `openAuthDialog` — authenticate an existing endpoint (opened on 401/403).
 * - `openAddEndpointDialog` — create a brand-new HTTP/S3 source (URL + name +
 *   optional auth) from the breadcrumb's Sources section; the new backend is
 *   registered and selected.
 *
 * Credentials live in memory for the session and — only when the user ticks
 * "remember" — in localStorage, keyed by the endpoint base URL.
 * Presigned URLs need no field: the signature travels in the URL itself, so
 * the user pastes the presigned base as the endpoint.
 */

const KEY = (base: string) => `lazhar:storage-auth:${base}`;

/** In-memory (session) credentials per endpoint base URL. */
const sessionAuth = new Map<string, HttpAuth>();

export function getAuth(base: string): HttpAuth | undefined {
  const mem = sessionAuth.get(base);
  if (mem) return mem;
  try {
    const raw = localStorage.getItem(KEY(base));
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as HttpAuth;
    if (parsed && (parsed.bearer || parsed.headers)) {
      sessionAuth.set(base, parsed);
      return parsed;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

export function saveAuth(base: string, auth: HttpAuth, remember: boolean): void {
  sessionAuth.set(base, auth);
  try {
    if (remember) localStorage.setItem(KEY(base), JSON.stringify(auth));
    else localStorage.removeItem(KEY(base));
  } catch {
    /* storage unavailable — session-only credentials */
  }
}

export function clearAuth(base: string): void {
  sessionAuth.delete(base);
  try {
    localStorage.removeItem(KEY(base));
  } catch {
    /* ignore */
  }
}

// --- shared auth fields ------------------------------------------------------

/** Markup for the scheme/token/header/presigned fields (ids prefixed with `af-`). */
function authFieldsHtml(): string {
  return `
    <div class="inspector-field">
      <label class="inspector-field__label" for="af-kind">Scheme</label>
      <select id="af-kind" class="field">
        <option value="none">None (public endpoint)</option>
        <option value="bearer">Bearer token (Authorization header)</option>
        <option value="header">Custom header (e.g. x-api-key)</option>
        <option value="presigned">Presigned URL (signature in the URL)</option>
      </select>
    </div>
    <div id="af-bearer" class="inspector-field hidden">
      <label class="inspector-field__label" for="af-token">Token</label>
      <input id="af-token" class="field" type="password" autocomplete="off" placeholder="••••••••" />
    </div>
    <div id="af-header" class="inspector-field hidden">
      <label class="inspector-field__label" for="af-header-name">Header name</label>
      <input id="af-header-name" class="field" type="text" autocomplete="off" placeholder="x-api-key" />
      <label class="inspector-field__label mt-1" for="af-header-value">Header value</label>
      <input id="af-header-value" class="field" type="password" autocomplete="off" placeholder="••••••••" />
    </div>
    <p id="af-presigned-note" class="inspector-field__hint hidden">
      Presigned URLs already carry their signature in the query string — paste the presigned
      base URL as the endpoint and choose “None” here.
    </p>`;
}

/** Wire the scheme select to show/hide the matching field group. */
function wireAuthFields(el: HTMLElement): void {
  const kind = el.querySelector<HTMLSelectElement>("#af-kind")!;
  const sync = () => {
    const k = kind.value;
    el.querySelector("#af-bearer")!.classList.toggle("hidden", k !== "bearer");
    el.querySelector("#af-header")!.classList.toggle("hidden", k !== "header");
    el.querySelector("#af-presigned-note")!.classList.toggle("hidden", k !== "presigned");
  };
  kind.addEventListener("change", sync);
  sync();
}

/** Read the chosen scheme from the shared fields. `null` = no auth. */
function readAuth(el: HTMLElement): HttpAuth | null {
  const kind = el.querySelector<HTMLSelectElement>("#af-kind")!.value;
  if (kind === "bearer") {
    const token = (el.querySelector("#af-token") as HTMLInputElement).value.trim();
    if (token) return { bearer: token };
  } else if (kind === "header") {
    const name = (el.querySelector("#af-header-name") as HTMLInputElement).value.trim();
    const value = (el.querySelector("#af-header-value") as HTMLInputElement).value;
    if (name && value) return { headers: { [name]: value } };
  }
  return null; // none / presigned (the URL itself is the credential)
}

function rememberCheckboxHtml(): string {
  return `<label class="flex items-center gap-2 text-[12px] text-zinc-400 select-none">
      <input id="af-remember" type="checkbox" class="accent-zinc-100" />
      Remember for this browser (stored in localStorage)
    </label>`;
}

/** Shared modal shell; returns { el, close } so callers can wire their buttons. */
function openModal(html: string, label: string): { el: HTMLElement; close: () => void } {
  const root = document.getElementById("modal-root")!;
  root.innerHTML = "";
  const el = h(`<div>
    <div class="modal-backdrop" data-close></div>
    <div class="modal-card !w-[440px]" role="dialog" aria-modal="true" aria-label="${esc(label)}">
      ${html}
    </div>
  </div>`);
  root.append(el);
  refreshIcons();
  let done = false;
  const close = () => {
    if (done) return;
    done = true;
    root.innerHTML = "";
    document.removeEventListener("keydown", onKey);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") close();
  };
  document.addEventListener("keydown", onKey);
  el.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", close));
  return { el, close };
}

// --- dialog 1: authenticate an existing endpoint ------------------------------

export interface AuthDialogOptions {
  /** Endpoint base URL (with or without trailing slash). */
  base: string;
  /** Storage entry name shown in the dialog. */
  entryName: string;
  /** Why the dialog opened, e.g. "401 Unauthorized". */
  reason?: string;
  /** Called with the chosen auth (null = continue without auth). */
  onSubmit: (auth: HttpAuth | null, remember: boolean) => void;
}

export function openAuthDialog(opts: AuthDialogOptions): void {
  const base = opts.base.replace(/\/+$/, "");
  const { el, close } = openModal(
    `<div class="flex items-center mb-1">
        <span class="section-label">Endpoint authentication</span>
        <div class="flex-1"></div>
        <button class="tool-btn" data-close title="Close (Esc)"><i data-lucide="x" class="w-4 h-4"></i></button>
      </div>
      <p class="text-[12px] text-zinc-500 mb-4">
        <span class="font-mono text-zinc-400">${esc(base)}</span> (${esc(opts.entryName)})
        ${opts.reason ? `<br><span class="text-amber-400/90">${esc(opts.reason)}</span>` : ""}
      </p>
      <div class="flex flex-col gap-3">
        ${authFieldsHtml()}
        ${rememberCheckboxHtml()}
        <div class="flex items-center gap-2 mt-1">
          <button id="auth-submit" class="btn btn-solid flex-1">Connect</button>
          <button id="auth-skip" class="btn flex-1">Continue without auth</button>
        </div>
        ${getAuth(base) ? `<button id="auth-forget" class="btn-slim mt-1 self-start text-zinc-500" title="Remove the credentials stored for this endpoint"><i data-lucide="key-round" class="w-3.5 h-3.5"></i>Forget saved credentials</button>` : ""}
      </div>`,
    "Endpoint authentication"
  );
  wireAuthFields(el);
  el.querySelector("#auth-submit")!.addEventListener("click", () => {
    const remember = (el.querySelector("#af-remember") as HTMLInputElement).checked;
    const auth = readAuth(el);
    close();
    opts.onSubmit(auth, remember);
  });
  el.querySelector("#auth-skip")!.addEventListener("click", () => {
    close();
    opts.onSubmit(null, false);
  });
  el.querySelector("#auth-forget")?.addEventListener("click", () => {
    clearAuth(base);
    close();
    opts.onSubmit(null, false);
  });
}

// --- dialog 2: create + use a new HTTP/S3 endpoint ---------------------------

export interface NewEndpoint {
  name: string;
  base: string;
  auth: HttpAuth | null;
  remember: boolean;
}

/** "Add HTTP/S3 endpoint…": name, URL and optional auth for a new source. */
export function openAddEndpointDialog(opts: { onSubmit: (ep: NewEndpoint) => void }): void {
  const { el, close } = openModal(
    `<div class="flex items-center mb-1">
        <span class="section-label">Add HTTP/S3 endpoint</span>
        <div class="flex-1"></div>
        <button class="tool-btn" data-close title="Close (Esc)"><i data-lucide="x" class="w-4 h-4"></i></button>
      </div>
      <p class="text-[12px] text-zinc-500 mb-4">
        Register a new storage source. Projects are stored as
        <span class="font-mono">GET/PUT/DELETE {base}/projects/{id}</span>.
      </p>
      <div class="flex flex-col gap-3">
        <div class="inspector-field">
          <label class="inspector-field__label" for="af-name">Name</label>
          <input id="af-name" class="field" type="text" placeholder="Team S3 bucket" />
        </div>
        <div class="inspector-field">
          <label class="inspector-field__label" for="af-url">Endpoint URL</label>
          <input id="af-url" class="field font-mono !text-[11.5px]" type="url" placeholder="https://s3.example.com/lazhar (or a presigned URL)" />
        </div>
        ${authFieldsHtml()}
        ${rememberCheckboxHtml()}
        <p id="af-error" class="text-[11.5px] text-red-400 hidden"></p>
        <div class="flex items-center gap-2 mt-1">
          <button id="ep-submit" class="btn btn-solid flex-1">Add &amp; use endpoint</button>
          <button id="ep-cancel" class="btn flex-1">Cancel</button>
        </div>
      </div>`,
    "Add HTTP/S3 endpoint"
  );
  wireAuthFields(el);
  const err = el.querySelector("#af-error")!;
  el.querySelector("#ep-cancel")!.addEventListener("click", close);
  el.querySelector("#ep-submit")!.addEventListener("click", () => {
    const name = (el.querySelector("#af-name") as HTMLInputElement).value.trim() || "HTTP endpoint";
    const rawUrl = (el.querySelector("#af-url") as HTMLInputElement).value.trim();
    let base: string;
    try {
      const u = new URL(rawUrl);
      if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("protocol");
      base = u.toString().replace(/\/+$/, "");
    } catch {
      err.textContent = "Enter a valid http(s) URL — or a presigned URL (signature in the query string).";
      err.classList.remove("hidden");
      return;
    }
    const remember = (el.querySelector("#af-remember") as HTMLInputElement).checked;
    const auth = readAuth(el);
    close();
    opts.onSubmit({ name, base, auth, remember });
  });
}
