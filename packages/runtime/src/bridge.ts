import type { RawFetch } from "./services";

const NULL_BODY = new Set([101, 204, 205, 304]);

export function toFetch(raw: RawFetch): typeof fetch {
  const impl = async (input: URL | RequestInfo, init?: RequestInit) => {
    const req = new Request(input, init);
    const body = req.method === "GET" || req.method === "HEAD" ? undefined : await req.arrayBuffer();
    const r = await raw(req.url, { method: req.method, headers: [...req.headers], body });
    return new Response(NULL_BODY.has(r.status) ? null : r.body, {
      status: r.status, statusText: r.statusText, headers: r.headers,
    });
  };
  return impl as typeof fetch;   // Bun/undici fetch typing requires `preconnect`; not needed here
}

