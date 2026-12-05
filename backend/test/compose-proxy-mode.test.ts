import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, relative } from "node:path";
import { parse as parseYaml } from "yaml";

// D13: the compose stack's proxy mode (BEHIND_PROXY), read statically from compose/ relative to
// this file, as D07's test does. No Docker, no key, no network. Files are read inside each case,
// so a missing file is a failing case, not a crash.

const composeDir = fileURLToPath(new URL("../../compose/", import.meta.url));

function read(file: string): string {
  return readFileSync(join(composeDir, file), "utf8");
}

function webService(): any {
  const doc = parseYaml(read("compose.yaml"));
  const web = doc?.services?.web;
  if (!web) throw new Error("compose/compose.yaml has no service web");
  return web;
}

function kv(v: any): Record<string, string> {
  const out: Record<string, string> = {};
  if (Array.isArray(v)) {
    for (const item of v) {
      const s = String(item);
      const i = s.indexOf("=");
      if (i < 0) out[s] = "";
      else out[s.slice(0, i)] = s.slice(i + 1);
    }
  } else if (v && typeof v === "object") {
    for (const [k, val] of Object.entries(v)) out[k] = val === null || val === undefined ? "" : String(val);
  }
  return out;
}

function stripComments(text: string): string {
  return text
    .split("\n")
    .map((l) => l.replace(/(^|\s)#.*$/, "$1"))
    .join("\n");
}

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

// The main Caddyfile, and every other file under compose/ it could import (anything that is not
// the compose files, the env example or a Dockerfile).
function caddyTexts(): { main: string; all: string } {
  const main = stripComments(read("Caddyfile"));
  const others = walk(composeDir)
    .map((p) => relative(composeDir, p))
    .filter((f) => f !== "Caddyfile")
    .filter((f) => !/^compose.*\.ya?ml$/.test(f) && f !== ".env.example" && !/Dockerfile/.test(f))
    .map((f) => stripComments(read(f)));
  return { main, all: [main, ...others].join("\n") };
}

interface Block {
  header: string; // the address line, without the opening brace
  text: string; // the whole block, header to closing brace
  kind: "snippet" | "global" | "site";
}

// Top-level blocks by brace matching. Placeholders such as {$DOMAIN} or {path} open no block.
function topBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  let depth = 0;
  let cur: string[] = [];
  let header = "";
  for (const line of text.split("\n")) {
    const bare = line.replace(/\{[^{}\s]*\}/g, "");
    const opens = (bare.match(/\{/g) ?? []).length;
    const closes = (bare.match(/\}/g) ?? []).length;
    if (depth === 0 && opens > closes) {
      header = line.slice(0, line.lastIndexOf("{")).trim();
      cur = [line];
    } else if (depth > 0) {
      cur.push(line);
    }
    depth += opens - closes;
    if (depth === 0 && cur.length > 0) {
      const kind = header === "" ? "global" : /^\(.+\)$/.test(header) ? "snippet" : "site";
      blocks.push({ header, text: cur.join("\n"), kind });
      cur = [];
    }
  }
  return blocks;
}

function occurrences(text: string, needle: string | RegExp): number {
  if (typeof needle === "string") return text.split(needle).length - 1;
  return (text.match(new RegExp(needle.source, needle.flags.replace("g", "") + "g")) ?? []).length;
}

describe("D13 compose proxy mode", () => {
  it("D13-AC-1: the setting: web gets BEHIND_PROXY defaulting to off, and .env.example has BEHIND_PROXY=off", () => {
    const env = kv(webService().environment);
    expect(env.BEHIND_PROXY).toBe("${BEHIND_PROXY:-off}");
    expect(read(".env.example")).toMatch(/^BEHIND_PROXY=off\s*$/m);
  });

  it("D13-AC-1: the start command: /bin/sh -c sets and exports DOMAIN with http:// when BEHIND_PROXY is on, then execs caddy", () => {
    const cmd = webService().command;
    let shell = "";
    let flag = "";
    let script = "";
    if (Array.isArray(cmd)) {
      expect(cmd.length).toBe(3);
      shell = String(cmd[0]);
      flag = String(cmd[1]);
      script = String(cmd[2]);
    } else {
      const m = /^\s*(\S+)\s+(-c)\s+([\s\S]+)$/.exec(String(cmd ?? ""));
      expect(m, "web has a command string of the form /bin/sh -c <script>").not.toBeNull();
      shell = m![1] ?? "";
      flag = m![2] ?? "";
      script = (m![3] ?? "").trim().replace(/^(["'])([\s\S]*)\1$/, "$2");
    }
    expect(shell).toBe("/bin/sh");
    expect(flag).toBe("-c");
    expect(script).toContain("$$BEHIND_PROXY");
    expect(script).toMatch(/\bon\b/);
    expect(script).toContain("http://");
    expect(script).toContain("$$DOMAIN");
    expect(script).toMatch(/\bDOMAIN=/);
    expect(script).toMatch(/\bexport\s+DOMAIN\b/);
    expect(script.trim()).toMatch(/(^|[;&\s])exec caddy run --config \/etc\/caddy\/Caddyfile --adapter caddyfile$/);
  });

  it("D13-AC-1: the switch: the main Caddyfile reads {$BEHIND_PROXY:off}", () => {
    expect(caddyTexts().main).toContain("{$BEHIND_PROXY:off}");
  });

  it("D13-AC-2: one site block: {$DOMAIN} {, no http:// or :80 site address, routing and basic-auth import once each inside it", () => {
    const { main, all } = caddyTexts();
    const sites = topBlocks(main).filter((b) => b.kind === "site");
    expect(sites.length).toBe(1);
    const site = sites[0] ?? { header: "", text: "", kind: "site" as const };
    expect((site.text.split("\n")[0] ?? "").trim()).toBe("{$DOMAIN} {");

    for (const b of topBlocks(all).filter((b) => b.kind === "site")) {
      expect(b.header).not.toMatch(/http:\/\//);
      expect(b.header).not.toMatch(/:80(\s|,|$)/);
    }

    const once: Array<[string, string | RegExp]> = [
      ["basic-auth import", /^\s*import\s+basic_auth_\{\$BASIC_AUTH:off\}\s*$/m],
      ["/api/* handle", /^\s*handle\s+\/api\/\*\s*\{/m],
      ["/health handle", /^\s*handle\s+\/health\s*\{/m],
      ["/audio/* handle", /^\s*handle(_path)?\s+\/audio\/\*\s*\{/m],
      ["try_files fallback", /^\s*try_files\s+\{path\}\s+\/index\.html\s*$/m],
    ];
    for (const [name, re] of once) {
      expect(occurrences(all, re), `${name} appears once in the Caddyfile text`).toBe(1);
      expect(occurrences(site.text, re), `${name} appears once inside the site block`).toBe(1);
    }
  });

  it("D13-AC-2: the client address: trusted_proxies static private_ranges and client_ip_headers CF-Connecting-IP, outside the site block", () => {
    const { main, all } = caddyTexts();
    const site = topBlocks(main).find((b) => b.kind === "site");
    expect(site, "the Caddyfile has a site block").toBeDefined();
    const outside = all.replace(site!.text, "");
    expect(outside).toMatch(/\btrusted_proxies\s+static\s+private_ranges\b/);
    expect(outside).toMatch(/\bclient_ip_headers\s+CF-Connecting-IP\b/);
    expect(site!.text).not.toMatch(/trusted_proxies|client_ip_headers/);
  });
});
