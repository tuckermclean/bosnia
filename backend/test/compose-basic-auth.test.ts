// D08: with BASIC_AUTH=on, the Caddyfile lets the app's Bearer calls through, except the token routes;
// compose.yaml refuses an empty DOMAIN. Reads compose/ and backend/src/ as text (no Docker, key or network).
import { describe, it, expect } from "vitest";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, relative } from "node:path";
import { parse as parseYaml } from "yaml";

const composeDir = fileURLToPath(new URL("../../compose/", import.meta.url));
const srcDir = fileURLToPath(new URL("../src/", import.meta.url));

// The Caddyfile plus every other text file under compose/ it could import (as D07's test reads them).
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
  // inline matcher: a path (or *) right after the directive name
  return token;
}

describe("D08-AC-1: basic auth with BASIC_AUTH=on lets the app's Bearer calls through", () => {
  it("D08-AC-1: the matcher of basic_auth names /health, an Authorization header on Bearer, and /api/*", () => {
    const m = basicAuthMatcherText();
    expect(m).toContain("/health");
    expect(m).toMatch(/\bheader\b[^\n]*\bAuthorization\b[^\n]*\bBearer\b/i);
    expect(m).toContain("/api/*");
  });

  it("D08-AC-1: every /api/ route registered without requireAuth is named in that matcher", () => {
    const files = [
      ...readdirSync(join(srcDir, "routes")).filter((f) => f.endsWith(".ts")).map((f) => join(srcDir, "routes", f)),
      join(srcDir, "app.ts"),
    ].filter((f) => existsSync(f));
    const open = new Set<string>();
    for (const f of files) {
      const src = readFileSync(f, "utf8");
      for (const call of src.matchAll(/\bapp\s*\.\s*(?:get|post|put|patch|delete)\s*(?:<[^>(]*>)?\s*\(\s*(["'`])(\/api\/[^"'`]*)\1/g)) {
        // the call's argument text up to the handler: options sit between the path and the first function
        const tail = src.slice(call.index! + call[0].length, call.index! + call[0].length + 400);
        const options = tail.split(/\b(?:async\b|function\b)|=>|\(\s*(?:request|req|_)\b/)[0] ?? "";
        if (!/\brequireAuth\b/.test(options)) open.add(call[2]!);
      }
    }
    expect(open.size).toBeGreaterThan(0);
    expect([...open].sort()).toEqual(["/api/auth/login", "/api/auth/refresh", "/api/auth/register"]);
    const m = basicAuthMatcherText();
    for (const route of open) {
      expect(m.split(/\s+/), `${route} named in the basic_auth matcher`).toContain(route);
    }
  });
});

describe("D08-AC-2: compose.yaml refuses an empty DOMAIN", () => {
  it("D08-AC-2: web's DOMAIN is ${DOMAIN:?message}", () => {
    const doc = parseYaml(readFileSync(join(composeDir, "compose.yaml"), "utf8")) as {
      services: Record<string, { environment?: Record<string, unknown> | string[] }>;
    };
    const env = doc.services.web?.environment;
    expect(env, "web has an environment").toBeTruthy();
    const value = Array.isArray(env)
      ? env.find((e) => e.startsWith("DOMAIN="))?.slice("DOMAIN=".length)
      : (env as Record<string, unknown>).DOMAIN;
    expect(String(value)).toMatch(/^\$\{DOMAIN:\?[^}]+\}$/);
  });
});
