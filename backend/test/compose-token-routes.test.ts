// D10: with BASIC_AUTH=on, the patterns that the Caddyfile's Bearer exclusion keeps behind basic auth cover
// the token routes and their variants (trailing slash, `;x`, `/x`, uppercase), and not the other routes.
// Reads compose/ and backend/src/ as text (no Docker, key or network).
import { describe, it, expect } from "vitest";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, relative } from "node:path";

const composeDir = fileURLToPath(new URL("../../compose/", import.meta.url));
const srcDir = fileURLToPath(new URL("../src/", import.meta.url));

// The Caddyfile plus every other text file under compose/ it could import.
function caddyText(): string {
  let all = readFileSync(join(composeDir, "Caddyfile"), "utf8");
  const walk = (dir: string) => {
    for (const f of readdirSync(dir).sort()) {
      const p = join(dir, f);
      if (statSync(p).isDirectory()) {
        walk(p);
        continue;
      }
      const rel = relative(composeDir, p);
      if (rel === "Caddyfile" || rel === "compose.yaml" || /^web\.Dockerfile/.test(rel) || /(^|\/)\.env/.test(rel)) continue;
      all += "\n" + readFileSync(p, "utf8");
    }
  };
  walk(composeDir);
  return all;
}

const stripComments = (s: string) => s.replace(/^\s*#.*$/gm, "").replace(/\s#.*$/gm, "");

// Text from the `{` at index `open` to its matching `}`, exclusive of the outer braces.
function braceBody(s: string, open: number): string {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    if (s[i] === "{") depth++;
    else if (s[i] === "}" && --depth === 0) return s.slice(open + 1, i);
  }
  throw new Error("unbalanced braces in the Caddyfile");
}

// The text of the request matcher that the basic_auth directive in the basic_auth_on snippet uses.
function basicAuthMatcherText(): string {
  const text = stripComments(caddyText());
  const snip = text.match(/^\s*\(basic_auth_on\)\s*\{/m);
  expect(snip, "a basic_auth_on snippet").not.toBeNull();
  const open = snip!.index! + snip![0].length - 1;
  const body = braceBody(text, open);
  const dir = body.match(/^\s*basic_?auth\b([^\n]*)/m);
  expect(dir, "a basic_auth directive in basic_auth_on").not.toBeNull();
  const rest = dir![1]!.replace(/\{\s*$/, "").trim();
  const token = rest.split(/\s+/)[0] ?? "";
  if (token.startsWith("@")) {
    const name = token.slice(1).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const def = new RegExp(`^[ \\t]*@${name}(?=[ \\t])([^\\n]*)`, "m").exec(body);
    expect(def, `a definition of the matcher ${token}`).not.toBeNull();
    const line = def![1]!;
    const brace = line.match(/^\s*\{\s*$/);
    if (brace) return braceBody(body, def!.index + def![0].length - line.length + line.indexOf("{"));
    return line; // single-line form
  }
  return token;
}

// The body of the innermost brace block of the matcher that names the Authorization header on Bearer.
function bearerBlockText(): string {
  const m = basicAuthMatcherText();
  const h = m.match(/^[ \t]*header\b[^\n]*\bAuthorization\b[^\n]*\bBearer\b[^\n]*$/im);
  expect(h, "a header Authorization Bearer line in the basic_auth matcher").not.toBeNull();
  let depth = 0;
  let open = -1;
  for (let i = h!.index!; i >= 0; i--) {
    if (m[i] === "}") depth++;
    else if (m[i] === "{") {
      if (depth === 0) {
        open = i;
        break;
      }
      depth--;
    }
  }
  expect(open, "a block around the Bearer header line").toBeGreaterThanOrEqual(0);
  return braceBody(m, open);
}

type Pattern = { kind: "path" | "path_regexp"; text: string };

function protectedPatterns(): Pattern[] {
  const out: Pattern[] = [];
  for (const line of bearerBlockText().split("\n")) {
    const words = line.trim().split(/\s+/);
    if (words[0] !== "not") continue;
    if (words[1] === "path") {
      for (const w of words.slice(2)) out.push({ kind: "path", text: w });
    } else if (words[1] === "path_regexp") {
      const args = words.slice(2);
      const pattern = args.length > 1 ? args[args.length - 1]! : args[0];
      if (pattern !== undefined) out.push({ kind: "path_regexp", text: pattern });
    }
  }
  return out;
}

function matches(p: Pattern, path: string): boolean {
  if (p.kind === "path_regexp") {
    let src = p.text;
    let flags = "";
    if (src.startsWith("(?i)")) {
      src = src.slice(4);
      flags = "i";
    }
    return new RegExp(src, flags).test(path);
  }
  const pat = p.text.toLowerCase();
  const s = path.toLowerCase();
  const star = pat.startsWith("*");
  const end = pat.endsWith("*") && pat.length > 1;
  if (star && end) return s.includes(pat.slice(1, -1));
  if (star) return s.endsWith(pat.slice(1));
  if (end) return s.startsWith(pat.slice(0, -1));
  if (pat === "*") return true;
  return s === pat;
}

const show = (ps: Pattern[]) => ps.map((p) => `${p.kind} ${p.text}`).join(" | ") || "(none)";

function tokenRoutes(): string[] {
  const files = [
    ...readdirSync(join(srcDir, "routes")).filter((f) => f.endsWith(".ts")).map((f) => join(srcDir, "routes", f)),
    join(srcDir, "app.ts"),
  ].filter((f) => existsSync(f));
  const open = new Set<string>();
  for (const f of files) {
    const src = readFileSync(f, "utf8");
    for (const call of src.matchAll(/\bapp\s*\.\s*(?:get|post|put|patch|delete)\s*(?:<[^>(]*>)?\s*\(\s*(["'`])(\/api\/[^"'`]*)\1/g)) {
      const tail = src.slice(call.index! + call[0].length, call.index! + call[0].length + 400);
      const options = tail.split(/\b(?:async\b|function\b)|=>|\(\s*(?:request|req|_)\b/)[0] ?? "";
      if (!/\brequireAuth\b/.test(options)) open.add(call[2]!);
    }
  }
  return [...open].sort();
}

describe("D10-AC-1: the token routes and their variants stay behind basic auth", () => {
  const routes = tokenRoutes();
  const patterns = protectedPatterns();

  it("D10-AC-1: the backend registers token routes, and the Bearer exclusion has protected patterns", () => {
    expect(routes.length).toBeGreaterThan(0);
    expect(routes).toEqual(["/api/auth/login", "/api/auth/refresh", "/api/auth/register"]);
    expect(patterns.length, "protected patterns in the Bearer block").toBeGreaterThan(0);
  });

  const variants: [string, (r: string) => string][] = [
    ["the route itself", (r) => r],
    ["with a trailing /", (r) => r + "/"],
    ["with ;x appended", (r) => r + ";x"],
    ["with /x appended", (r) => r + "/x"],
    ["in uppercase", (r) => r.toUpperCase()],
  ];
  for (const route of routes) {
    for (const [label, make] of variants) {
      it(`D10-AC-1: ${route} ${label} is matched by a protected pattern`, () => {
        const variant = make(route);
        const hit = patterns.filter((p) => matches(p, variant));
        expect(hit.length, `route ${route}, variant ${variant}: no protected pattern matches; patterns found: ${show(patterns)}`).toBeGreaterThan(0);
      });
    }
  }

  for (const other of ["/api/auth/me", "/api/courses"]) {
    it(`D10-AC-1: ${other} is matched by no protected pattern`, () => {
      const hit = patterns.filter((p) => matches(p, other));
      expect(hit.length, `${other} matched by: ${show(hit)}`).toBe(0);
    });
  }
});
