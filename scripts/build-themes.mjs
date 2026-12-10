// Generates studio.css (styles.css + generated theme layers + polish.css) from the two source files.
//
// styles.css is written as the light "daylight desk" theme. This script walks every rule,
// finds neutral colours and emits an override for each alternative theme
// (:root[data-theme="dark"], :root[data-theme="midnight"]) and for each accent colour
// (:root[data-accent="..."]). Run with: npm run build:themes
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = readFileSync(join(root, "styles.css"), "utf8").replace(/\r\n/g, "\n");

// ---------- colour helpers ----------
const clamp = (n, a = 0, b = 1) => Math.min(b, Math.max(a, n));
function parseColor(tok) {
  let m = tok.match(/^#([0-9a-f]{3,8})$/i);
  if (m) {
    let h = m[1];
    if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join("");
    const n = (i) => parseInt(h.slice(i, i + 2), 16);
    return { r: n(0), g: n(2), b: n(4), a: h.length === 8 ? n(6) / 255 : 1 };
  }
  m = tok.match(/^rgba?\(\s*([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)(?:[ ,/]+([\d.]+%?))?\s*\)$/i);
  if (m) {
    let a = m[4] === undefined ? 1 : m[4].endsWith("%") ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
    return { r: +m[1], g: +m[2], b: +m[3], a };
  }
  return null;
}
function toHsl({ r, g, b }) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  const l = (max + min) / 2;
  let h = 0, s = 0;
  if (d) {
    s = d / (1 - Math.abs(2 * l - 1));
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h = (h * 60 + 360) % 360;
  }
  return { h, s, l, chroma: d };
}
function fromHsl(h, s, l, a = 1) {
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2;
  let [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  const to = (v) => Math.round(clamp(v + m) * 255);
  return a < 1 ? `rgba(${to(r)},${to(g)},${to(b)},${+a.toFixed(3)})` : "#" + [r, g, b].map((v) => to(v).toString(16).padStart(2, "0")).join("");
}
const isNeutral = (c) => toHsl(c).chroma < 0.13;
// the accent family: saturated reds/oranges used for the "tally" accent
const isAccent = (c) => { const k = toHsl(c); return k.chroma > 0.25 && (k.h < 22 || k.h > 345) && k.s > 0.5; };

// ---------- themes ----------
// background-ish: dark surfaces stay dark, light surfaces flip to a dark ramp
function bgMap(c, hue, sat) {
  const { l } = toHsl(c);
  if (l < 0.22) return fromHsl(hue, sat, l, c.a);
  return fromHsl(hue, sat, clamp(0.075 + (1 - l) * 0.55), c.a);
}
function lineMap(c, hue, sat) {
  const { l } = toHsl(c);
  if (c.a < 1 && l < 0.3) return `rgba(255,255,255,${+Math.min(0.2, c.a * 1.1).toFixed(3)})`;
  return fromHsl(hue, sat, clamp(0.075 + (1 - l) * 0.55 + 0.1), c.a);
}
function textMap(c, hue, sat) {
  const { l } = toHsl(c);
  if (l > 0.85) return null; // white text sits on a dark or accent surface already
  return fromHsl(hue, sat, clamp(0.97 - l * 0.95), c.a);
}
const THEMES = {
  dark: { hue: 150, sat: 0.07 },
  midnight: { hue: 224, sat: 0.42 },
};
const ACCENTS = {
  amber: { h: 36, s: 0.92, l: 0.5 },
  ocean: { h: 208, s: 0.82, l: 0.47 },
  forest: { h: 152, s: 0.6, l: 0.36 },
  violet: { h: 262, s: 0.72, l: 0.58 },
};

// ---------- css walking ----------
function splitBlocks(css) {
  // returns [{prelude, body}] for top-level rules; body is raw text between braces
  const out = [];
  let i = 0;
  while (i < css.length) {
    const open = css.indexOf("{", i);
    if (open < 0) break;
    let depth = 1, j = open + 1;
    while (j < css.length && depth) { if (css[j] === "{") depth++; else if (css[j] === "}") depth--; j++; }
    out.push({ prelude: css.slice(i, open).trim(), body: css.slice(open + 1, j - 1) });
    i = j;
  }
  return out;
}
const COLOR_RE = /#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)/g;
const BG_PROPS = /^(background|background-color|background-image|fill|--bg|--panel|--raised)$/;
const LINE_PROPS = /^(border|border-top|border-bottom|border-left|border-right|border-color|outline|outline-color|stroke|--line)$/;
const TEXT_PROPS = /^(color|--text|--muted|caret-color)$/;

function declsOf(body) {
  // naive split on ; outside parentheses
  const parts = []; let depth = 0, cur = "";
  for (const ch of body) {
    if (ch === "(") depth++; if (ch === ")") depth--;
    if (ch === ";" && !depth) { parts.push(cur); cur = ""; } else cur += ch;
  }
  if (cur.trim()) parts.push(cur);
  return parts.map((p) => { const k = p.indexOf(":"); return k < 0 ? null : { prop: p.slice(0, k).trim(), val: p.slice(k + 1).trim() }; }).filter(Boolean);
}

function transformRule(selector, body, themeFn, accentFn) {
  const decls = declsOf(body);
  const hasChromaBg = decls.some((d) => /^background/.test(d.prop) && (d.val.match(COLOR_RE) || []).some((t) => { const c = parseColor(t); return c && !isNeutral(c); }));
  const out = [];
  for (const d of decls) {
    let changed = false;
    const val = d.val.replace(COLOR_RE, (tok) => {
      const c = parseColor(tok);
      if (!c) return tok;
      let r = null;
      if (themeFn && isNeutral(c)) {
        if (BG_PROPS.test(d.prop)) r = themeFn.bg(c);
        else if (LINE_PROPS.test(d.prop)) r = themeFn.line(c);
        else if (TEXT_PROPS.test(d.prop) && !hasChromaBg) r = themeFn.text(c);
      }
      if (accentFn && isAccent(c)) r = accentFn(c);
      if (r && r !== tok) { changed = true; return r; }
      return tok;
    });
    if (changed) out.push(`${d.prop}:${val}`);
  }
  return out.length ? `${selector}{${out.join(";")}}` : "";
}

function walk(blocks, prefix, themeFn, accentFn) {
  let css = "";
  for (const b of blocks) {
    if (/^@media|^@supports/.test(b.prelude)) {
      const inner = walk(splitBlocks(b.body), prefix, themeFn, accentFn);
      if (inner) css += `${b.prelude}{${inner}}`;
    } else if (b.prelude.startsWith("@")) {
      continue; // keyframes, font-face, etc.
    } else {
      if (/\.sw-|\.theme-swatch|\.accent-dot/.test(b.prelude)) continue; // fixed preview colours
      const sel = b.prelude.split(",").map((s) => s.trim()).filter(Boolean).map((s) => (/^:root\b/.test(s) ? s.replace(/^:root/, `:root${prefix}`) : `:root${prefix} ${s}`)).join(",");
      css += transformRule(sel, b.body, themeFn, accentFn);
    }
  }
  return css;
}

const blocks = splitBlocks(src);
let css = "/* Generated by scripts/build-themes.mjs from styles.css and polish.css. Do not edit by hand. */\n" + src.trimEnd() + "\n\n/* ---- generated theme layers ---- */\n";

for (const [name, t] of Object.entries(THEMES)) {
  const fn = { bg: (c) => bgMap(c, t.hue, t.sat), line: (c) => lineMap(c, t.hue, t.sat), text: (c) => textMap(c, t.hue, t.sat) };
  css += `\n/* theme: ${name} */\n` + walk(blocks, `[data-theme="${name}"]`, fn, null).replace(/\}(?=[^}])/g, "}\n");
}
for (const [name, a] of Object.entries(ACCENTS)) {
  const fn = (c) => {
    const k = toHsl(c);
    // keep each original accent's relative lightness so hover/tint variants stay related
    return fromHsl(a.h, a.s, clamp(a.l + (k.l - 0.54)), c.a);
  };
  css += `\n/* accent: ${name} */\n` + walk(blocks, `[data-accent="${name}"]`, null, fn).replace(/\}(?=[^}])/g, "}\n");
}
// hand-tuned colours that read better than an automatic inversion
css += `\n/* hand-tuned */\n:root[data-theme="dark"] .audio-lane .music-clip,:root[data-theme="midnight"] .audio-lane .music-clip{background:#1f5a4c;border-color:#34b58b;color:#d9f6ec}\n`;
// ---- hand-written polish layer: prefix every selector so it beats the generated theme twins ----
function prefixPolish(blocksIn) {
  let out = "";
  for (const b of blocksIn) {
    if (b.prelude.startsWith("@media")) out += `${b.prelude}{${prefixPolish(splitBlocks(b.body))}}`;
    else if (b.prelude.startsWith("@")) continue;
    else out += b.prelude.split(",").map((x) => `:root:root ${x.trim()}`).join(",") + `{${b.body.trim()}}\n`;
  }
  return out;
}
const polishSrc = readFileSync(join(root, "polish.css"), "utf8").replace(/\r\n/g, "\n").replace(/\/\*[\s\S]*?\*\//g, "");
css += `\n/* tokens for every theme */\n:root{--hi:rgba(255,255,255,.6);--line-strong:rgba(16,23,20,.22);--raised-hover:#f1f3ef}\n`;
css += `:root[data-theme="dark"]{--bg:#121316;--panel:#181a1f;--raised:#22252c;--raised-hover:#292d35;--line:rgba(255,255,255,.08);--line-strong:rgba(255,255,255,.16);--hi:rgba(255,255,255,.04);--text:#e7e9ee;--muted:#98a0ad;--ink:#fff;--focus:0 0 0 2px #181a1f,0 0 0 4px var(--accent)}\n`;
css += `:root[data-theme="midnight"]{--bg:#0a0d17;--panel:#10152a;--raised:#1a2140;--raised-hover:#222a4d;--line:rgba(150,170,255,.11);--line-strong:rgba(150,170,255,.22);--hi:rgba(150,170,255,.05);--text:#e6e9f7;--muted:#9aa3c4;--ink:#fff}\n`;
css += `\n/* polish layer */\n` + prefixPolish(splitBlocks(polishSrc));
writeFileSync(join(root, "studio.css"), css.replace(/\n/g, "\r\n"));
console.log(`studio.css: ${(css.length / 1024).toFixed(1)} KB`);
