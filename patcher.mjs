// Patch Paseo Web UI HTML & JS bundles for Safari 15.0 / iOS 15.0.2 compatibility.

const LOOKBEHIND_LITERAL_REPLACEMENTS = [
  {
    name: "not-escaped-pipe-before-pipe",
    find: "/(?<!\\\\)\\|(?=\\|)/g",
    replace: 'globalThis.__paseoIos15.reNotEscaped("\\\\|(?=\\\\|)","g")',
  },
  {
    name: "not-escaped-html-entity",
    find: "/(?<!\\\\)&(?:#(?:[xX][\\da-fA-F]+|\\d+)|[a-zA-Z][a-zA-Z\\d]+);/g",
    replace:
      'globalThis.__paseoIos15.reNotEscaped("&(?:#(?:[xX][\\\\da-fA-F]+|\\\\d+)|[a-zA-Z][a-zA-Z\\\\d]+);","g")',
  },
  {
    name: "not-escaped-double-pipe",
    find: "/(?<!\\\\)\\|\\|/g",
    replace: 'globalThis.__paseoIos15.reNotEscaped("\\\\|\\\\|","g")',
  },
];

export function patchHtml(html, polyfillPath = "/__ios15/polyfill.js") {
  const tag = `<script src="${polyfillPath}"></script>`;
  if (html.includes(polyfillPath)) return html;

  // Insert right after <head> so polyfill runs before any module/deferred scripts
  if (/<head[^>]*>/i.test(html)) {
    return html.replace(/<head[^>]*>/i, (m) => `${m}\n    ${tag}`);
  }
  return `${tag}\n${html}`;
}

/**
 * Scan JS text for any remaining unquoted RegExp literals containing (?<= or (?<!.
 * Lightweight lexer that skips strings/template chunks so we only flag true regex literals.
 */
export function findRemainingLookbehindLiterals(code) {
  const hits = [];
  for (const needle of ["(?<!", "(?<="]) {
    let idx = 0;
    while ((idx = code.indexOf(needle, idx)) !== -1) {
      // Heuristic check: inspect preceding 40 chars to see if inside a bare /.../ literal
      const before = code.slice(Math.max(0, idx - 60), idx);
      const after = code.slice(idx, Math.min(code.length, idx + 80));
      // Known safe dynamic string contexts: inside quotes/backticks passed to new RegExp or String.raw
      const looksLikeBareLiteral =
        /(?:[=(,;:!&|?]\s*)\/(?:\\.|[^\\/\n"'])*$/.test(before) &&
        !/String\.raw`|new RegExp\(["'`]/.test(before);
      if (looksLikeBareLiteral) {
        hits.push({ index: idx, snippet: before.slice(-25) + after.slice(0, 45) });
      }
      idx += needle.length;
    }
  }
  return hits;
}

export function patchJs(code) {
  let out = code;
  const applied = [];

  for (const rule of LOOKBEHIND_LITERAL_REPLACEMENTS) {
    let count = 0;
    if (out.includes(rule.find)) {
      const parts = out.split(rule.find);
      count = parts.length - 1;
      out = parts.join(rule.replace);
    }
    applied.push({ name: rule.name, count });
  }

  const remainingLiterals = findRemainingLookbehindLiterals(out);
  return {
    code: out,
    applied,
    remainingLiterals,
  };
}
