import { useMemo } from "react";
import { Text, View } from "react-native";
import { StyleSheet, useUnistyles } from "react-native-unistyles";
import { WebView } from "react-native-webview";
import { useHtmlPreviewNavigationGuard } from "./html-preview-navigation";

// Sandboxed SVG viewer for native iOS 15: renders inline <svg> inside WKWebView with
// JavaScript disabled, strict CSP, and navigation blocking so animated (SMIL / CSS) SVGs
// never hit SDWebImageSVGCoder / CoreSVG (which crashes on iOS 15).
const ORIGIN_WHITELIST = ["*"];
const BASE_URL = "about:blank";
const SVG_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-src 'none'; object-src 'none'";

function skipDoctype(text: string, start: number): number {
  let i = start + 9;
  let bracketDepth = 0;
  let quote: '"' | "'" | null = null;
  while (i < text.length) {
    const ch = text[i];
    if (quote) {
      if (ch === quote) quote = null;
      i++;
      continue;
    }
    if (bracketDepth > 0 && text.startsWith("<!--", i)) {
      const commentEnd = text.indexOf("-->", i + 4);
      if (commentEnd === -1) return -1;
      i = commentEnd + 3;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "[") {
      bracketDepth++;
    } else if (ch === "]" && bracketDepth > 0) {
      bracketDepth--;
    } else if (ch === ">" && bracketDepth === 0) {
      return i + 1;
    }
    i++;
  }
  return -1;
}

/**
 * Strips BOM and leading XML declarations, comments, and DOCTYPEs (including `[...]` subsets),
 * then extracts the root `<svg ...>...</svg>` slice (case-insensitive).
 */
export function extractSvgMarkup(raw: string): string | null {
  const text = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
  let pos = 0;
  while (pos < text.length) {
    while (pos < text.length && /\s/.test(text[pos]!)) pos++;
    if (text.startsWith("<?", pos)) {
      const end = text.indexOf("?>", pos + 2);
      if (end === -1) return null;
      pos = end + 2;
      continue;
    }
    if (text.startsWith("<!--", pos)) {
      const end = text.indexOf("-->", pos + 4);
      if (end === -1) return null;
      pos = end + 3;
      continue;
    }
    if (text.slice(pos, pos + 9).toUpperCase() === "<!DOCTYPE") {
      const next = skipDoctype(text, pos);
      if (next === -1) return null;
      pos = next;
      continue;
    }
    break;
  }

  const tail = text.slice(pos);
  const openMatch = /<svg(?=\s|>)/i.exec(tail);
  if (!openMatch) return null;

  const start = openMatch.index;
  let lastCloseEnd = -1;
  const closeRe = /<\/svg\s*>/gi;
  closeRe.lastIndex = start;
  let closeMatch: RegExpExecArray | null;
  while ((closeMatch = closeRe.exec(tail)) !== null) {
    lastCloseEnd = closeMatch.index + closeMatch[0].length;
  }
  if (lastCloseEnd === -1) return null;
  return tail.slice(start, lastCloseEnd);
}

function buildSvgPreviewDocument(markup: string, bg: string): string {
  const css = [
    `html, body { margin: 0 !important; padding: 0 !important; width: 100% !important; height: 100% !important; background: ${bg} !important; overflow: hidden !important; }`,
    `.paseo-svg-stage { box-sizing: border-box !important; width: 100% !important; height: 100% !important; padding: 12px !important; display: flex !important; align-items: center !important; justify-content: center !important; overflow: auto !important; }`,
    `.paseo-svg-stage > svg { display: block !important; max-width: 100% !important; max-height: 100% !important; }`,
    `.paseo-svg-stage > svg[viewBox], .paseo-svg-stage > svg[viewbox] { width: 100% !important; height: 100% !important; }`,
  ].join(" ");
  return (
    `<!doctype html><html><head><meta charset="utf-8" />` +
    `<meta name="viewport" content="width=device-width, initial-scale=1, minimum-scale=1, maximum-scale=8, user-scalable=yes" />` +
    `<meta http-equiv="Content-Security-Policy" content="${SVG_CSP}" />` +
    `<style>${css}</style></head><body><div class="paseo-svg-stage">${markup}</div></body></html>`
  );
}

export function FileSvgPreview({ svg, testID }: { svg: string; testID?: string }) {
  const { theme } = useUnistyles();
  const bg = theme.colors.surface0;
  const markup = useMemo(() => extractSvgMarkup(svg), [svg]);
  const document = useMemo(
    () => (markup ? buildSvgPreviewDocument(markup, bg) : ""),
    [bg, markup],
  );
  const source = useMemo(() => ({ html: document, baseUrl: BASE_URL }), [document]);
  const allowOnlyInitialDocument = useHtmlPreviewNavigationGuard(document);

  if (!markup) {
    return (
      <View style={styles.errorState} testID={testID ? `${testID}-error` : undefined}>
        <Text style={styles.errorText}>Invalid SVG</Text>
      </View>
    );
  }

  return (
    <WebView
      testID={testID}
      style={styles.webview}
      source={source}
      originWhitelist={ORIGIN_WHITELIST}
      onShouldStartLoadWithRequest={allowOnlyInitialDocument}
      javaScriptEnabled={false}
      setSupportMultipleWindows={false}
      javaScriptCanOpenWindowsAutomatically={false}
      domStorageEnabled={false}
      thirdPartyCookiesEnabled={false}
      cacheEnabled={false}
      incognito
      scalesPageToFit
    />
  );
}

const styles = StyleSheet.create((theme) => ({
  webview: {
    flex: 1,
    backgroundColor: theme.colors.surface0,
  },
  errorState: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: theme.spacing[4],
    backgroundColor: theme.colors.surface0,
  },
  errorText: {
    color: theme.colors.destructive,
    fontSize: theme.fontSize.base,
    textAlign: "center",
  },
}));
