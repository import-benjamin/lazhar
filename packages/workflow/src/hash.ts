const enc = new TextEncoder();

function encode(v: unknown, out: Uint8Array[], stack: Set<object>): void {
  const t = (s: string): void => { out.push(enc.encode(s)); };
  switch (typeof v) {
    case "undefined": return t("u");
    case "boolean": return t(v ? "T" : "F");
    case "number": return t(`n${Object.is(v, -0) ? "0" : String(v)};`);
    case "string": return t(`s${JSON.stringify(v)}`);
    case "object": break;
    default: throw new TypeError(`Cannot hash a value of type ${typeof v}`);
  }
  if (v === null) return t("N");
  if (v instanceof Uint8Array) { t(`b${v.byteLength}:`); out.push(v); return; }
  const proto = Object.getPrototypeOf(v);
  if (!Array.isArray(v) && proto !== Object.prototype && proto !== null)
    throw new TypeError("Cannot hash non-plain objects (Map, Set, Date, class instances)");
  if (stack.has(v)) throw new TypeError("Cannot hash a cyclic value");

  stack.add(v);
  if (Array.isArray(v)) {
    t("[");
    for (const x of v) { encode(x, out, stack); t(","); }
    t("]");
  } else {
    const o = v as Record<string, unknown>;
    t("{");
    for (const k of Object.keys(o).sort()) {
      if (o[k] === undefined) continue;                  // matches JSON semantics for object members
      t(`${JSON.stringify(k)}:`); encode(o[k], out, stack); t(",");
    }
    t("}");
  }
  stack.delete(v);
}

async function digest(parts: Uint8Array[]): Promise<string> {
  let n = 0;
  for (const p of parts) n += p.byteLength;
  const buf = new Uint8Array(n);
  let off = 0;
  for (const p of parts) { buf.set(p, off); off += p.byteLength; }
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", buf));
  return Array.from(h, (b) => b.toString(16).padStart(2, "0")).join("");
}

const memo = new WeakMap<object, Promise<string>>();

/** Memoized by object identity: documents flowing through a run are treated as immutable. */
export function hashValue(v: unknown): Promise<string> {
  const compute = () => Promise.resolve().then(() => { const parts: Uint8Array[] = []; encode(v, parts, new Set()); return digest(parts); });
  if (typeof v === "object" && v !== null) {
    let p = memo.get(v);
    if (!p) { p = compute(); memo.set(v, p); }
    return p;
  }
  return compute();
}

export const hashText = (s: string) => digest([enc.encode(s)]);
