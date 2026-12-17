/**
 * Minimal, dependency-free Markdown → HTML renderer for the SPEC.md sidesheet.
 *
 * Security model: the raw text is HTML-escaped FIRST, then structure is added
 * by wrapping known-safe patterns — so element content can never introduce
 * markup. Supported: headings (#–####), --- rules, `-` lists, pipe tables,
 * fenced code blocks, paragraphs, and inline **bold** / _italic_ / `code`.
 */

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Inline spans on already-escaped text: `code` → **bold** → _italic_. */
function inline(escaped: string): string {
  return escaped
    .replace(/`([^`]+)`/g, '<code class="md-code">$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[\s(])_([^_]+)_(?=$|[\s.,;:!?)])/g, "$1<em>$2</em>");
}

export function renderMarkdown(src: string): string {
  const lines = src.split("\n");
  const out: string[] = [];
  let i = 0;
  let para: string[] = [];
  let list: string[] = [];
  let table: string[] | null = null;
  let code: string[] | null = null;

  const flushPara = () => {
    if (para.length > 0) {
      out.push(`<p class="md-p">${inline(esc(para.join(" ")))}</p>`);
      para = [];
    }
  };
  const flushList = () => {
    if (list.length > 0) {
      out.push(`<ul class="md-ul">${list.map((li) => `<li>${inline(esc(li))}</li>`).join("")}</ul>`);
      list = [];
    }
  };
  const flushTable = () => {
    if (!table) return;
    // drop the |---|---| separator row(s)
    const body = table.filter((r) => !/^\s*\|?[\s:|-]+$/.test(r));
    const header = body[0] ?? "";
    const rows = body.slice(1);
    const cells = (row: string) =>
      row
        .replace(/^\s*\|/, "")
        .replace(/\|\s*$/, "")
        .split("|")
        .map((c) => inline(esc(c.trim())));
    out.push(
      `<table class="md-table"><thead><tr>${cells(header)
        .map((c) => `<th>${c}</th>`)
        .join("")}</tr></thead>` +
        `<tbody>${rows
          .map(
            (r) =>
              `<tr>${cells(r)
                .map((c) => `<td>${c}</td>`)
                .join("")}</tr>`
          )
          .join("")}</tbody></table>`
    );
    table = null;
  };

  while (i < lines.length) {
    const line = lines[i] ?? "";

    if (code !== null) {
      if (line.startsWith("```")) {
        out.push(`<pre class="md-pre"><code>${code.join("\n")}</code></pre>`);
        code = null;
      } else {
        code.push(line);
      }
      i += 1;
      continue;
    }

    if (line.startsWith("```")) {
      flushPara();
      flushList();
      flushTable();
      code = [];
      i += 1;
      continue;
    }

    // table row
    if (/^\s*\|.*\|\s*$/.test(line)) {
      flushPara();
      flushList();
      table = table ?? [];
      table.push(line);
      i += 1;
      continue;
    }
    flushTable();

    // blank line
    if (line.trim() === "") {
      flushPara();
      flushList();
      i += 1;
      continue;
    }

    // horizontal rule
    if (/^\s*-{3,}\s*$/.test(line)) {
      flushPara();
      flushList();
      out.push('<hr class="md-hr">');
      i += 1;
      continue;
    }

    // heading
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    if (h) {
      flushPara();
      flushList();
      const level = h[1]!.length;
      out.push(`<h${level} class="md-h${level}">${inline(esc(h[2]!))}</h${level}>`);
      i += 1;
      continue;
    }

    // list item
    const li = /^\s*[-*]\s+(.*)$/.exec(line);
    if (li) {
      flushPara();
      list.push(li[1]!);
      i += 1;
      continue;
    }

    // continuation of a list item (indented plain line)
    if (list.length > 0 && /^\s{2,}\S/.test(line)) {
      list[list.length - 1] += ` ${line.trim()}`;
      i += 1;
      continue;
    }

    para.push(line.trim());
    i += 1;
  }
  flushPara();
  flushList();
  flushTable();
  if (code !== null && code.length > 0) out.push(`<pre class="md-pre"><code>${code.join("\n")}</code></pre>`);
  return out.join("\n");
}
