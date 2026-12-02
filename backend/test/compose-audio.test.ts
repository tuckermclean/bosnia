import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// FOLLOWUPS.md relative to this test file (backend/test/ -> repo root).
const followups = readFileSync(fileURLToPath(new URL("../../FOLLOWUPS.md", import.meta.url)), "utf8");

// Body of the `## ` section whose title starts with the prefix; item wording is not pinned.
function sectionStarting(prefix: string): string {
  for (const part of followups.split(/^## /m).slice(1)) {
    const nl = part.indexOf("\n");
    if (part.slice(0, nl).trim().toLowerCase().startsWith(prefix.toLowerCase())) return part.slice(nl + 1);
  }
  throw new Error(`FOLLOWUPS.md has no "## ${prefix}" section`);
}

const items = (body: string) => body.split("\n").filter((l) => /^\s*[-*] \S/.test(l));

describe("pin R02-AC-2: FOLLOWUPS.md lists deferred work, known MVP limitations and done items", () => {
  it("R02-AC-2: lists deferred work as items", () => {
    expect(items(sectionStarting("Deferred")).length).toBeGreaterThan(0);
  });

  it("R02-AC-2: lists known MVP limitations as items", () => {
    expect(items(sectionStarting("Known MVP limitations")).length).toBeGreaterThan(0);
  });

  it("R02-AC-2: records done items under Done", () => {
    expect(items(sectionStarting("Done")).length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------------------------
// D09: lesson audio served by the compose stack (read without Docker, key or network).
// Files are read lazily inside each test, so a missing piece is a failing case, not a crash.
// ---------------------------------------------------------------------------------------------
import { resolve as audioResolve, posix as audioPosix } from "node:path";
import { parse as audioParseYaml } from "yaml";

const audioComposeDir = fileURLToPath(new URL("../../compose/", import.meta.url));
const audioRepoRoot = audioResolve(audioComposeDir, "..");

const audioRead = (file: string): string => readFileSync(audioResolve(audioComposeDir, file), "utf8");

function audioService(name: string): any {
  const doc = audioParseYaml(audioRead("compose.yaml"));
  const svc = doc?.services?.[name];
  if (!svc) throw new Error(`compose.yaml has no service ${name}`);
  return svc;
}

// web's volumes as { source, target, readOnly }, from the short or the long syntax
function audioVolumes(svc: any): { source: string; target: string; readOnly: boolean }[] {
  return (svc.volumes ?? []).map((v: any) => {
    if (v && typeof v === "object") {
      return { source: String(v.source ?? ""), target: String(v.target ?? ""), readOnly: v.read_only === true };
    }
    const parts = String(v).split(":");
    const modes = (parts[2] ?? "").split(",");
    return { source: parts[0] ?? "", target: parts[1] ?? "", readOnly: modes.includes("ro") };
  });
}

// the mount of content/audio-out into web, or undefined
function audioMount() {
  const want = audioResolve(audioRepoRoot, "content/audio-out");
  return audioVolumes(audioService("web")).find((v) => audioResolve(audioComposeDir, v.source) === want);
}

const audioEnv = (v: any): Record<string, string> => {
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
};

// text from the `{` at index `open` to its matching `}` (exclusive of both); throws when unbalanced
function audioBlockAt(text: string, open: number): string {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "{") depth++;
    else if (text[i] === "}" && --depth === 0) return text.slice(open + 1, i);
  }
  throw new Error("unbalanced braces in the Caddyfile");
}

// the Caddyfile without `#` comments (a `#` at the start of a line or after whitespace)
const audioCaddyfile = (): string =>
  audioRead("Caddyfile")
    .split(/\r?\n/)
    .map((l) => l.replace(/(^|\s)#.*$/, "$1"))
    .join("\n");

const audioContainerFolder = (): string => {
  const m = audioMount();
  if (!m) throw new Error("web has no mount of content/audio-out");
  return audioPosix.normalize(m.target).replace(/\/+$/, "");
};

describe("D09-AC-1: audio mount, backend default and settings", () => {
  it("D09-AC-1: web mounts ../content/audio-out read-only outside /srv", () => {
    const m = audioMount();
    expect(m, "a web volume whose source is <repo>/content/audio-out").toBeDefined();
    expect(m!.readOnly, "the mount is read-only (:ro or read_only: true)").toBe(true);
    const target = audioPosix.normalize(m!.target);
    expect(target.startsWith("/"), `${target} is an absolute container path`).toBe(true);
    expect(target === "/srv" || target.startsWith("/srv/"), `${target} is not /srv or under it`).toBe(false);
  });

  it("D09-AC-1: backend's AUDIO_BASE_URL defaults to ${AUDIO_BASE_URL:-https://${DOMAIN}/audio}", () => {
    expect(audioEnv(audioService("backend").environment).AUDIO_BASE_URL).toBe(
      "${AUDIO_BASE_URL:-https://${DOMAIN}/audio}",
    );
  });

  it("D09-AC-1: compose/.env.example names AUDIO_BASE_URL", () => {
    expect(audioRead(".env.example")).toMatch(/^\s*#?\s*AUDIO_BASE_URL=/m);
  });
});

describe("D09-AC-2: Caddyfile audio handle", () => {
  function audioHandle(): { block: string; beforeCatchAll: boolean } {
    const text = audioCaddyfile();
    const site = /^\s*\{\$DOMAIN(:[^}]*)?\}[^\n{]*\{/m.exec(text);
    if (!site) throw new Error("the Caddyfile has no {$DOMAIN} site block");
    const body = audioBlockAt(text, site.index + site[0].length - 1);
    const h = /^\s*handle(?:_path)?\s+\/audio\/\*\s*\{/m.exec(body);
    if (!h) throw new Error("the {$DOMAIN} site block has no handle for /audio/*");
    const catchAll = /^\s*handle\s*\{/m.exec(body);
    return {
      block: audioBlockAt(body, h.index + h[0].length - 1),
      beforeCatchAll: !catchAll || h.index < catchAll.index,
    };
  }

  it("D09-AC-2: /audio/* has its own handle in the site block, before the catch-all handle", () => {
    expect(audioHandle().beforeCatchAll).toBe(true);
  });

  it("D09-AC-2: the handle roots at the mounted folder and serves with file_server, no try_files", () => {
    const { block } = audioHandle();
    const root = /^\s*root\s+(?:\*\s+)?(\S+)/m.exec(block);
    expect(root, "a root directive in the /audio/* handle").not.toBeNull();
    expect(audioPosix.normalize(root![1]!).replace(/\/+$/, "")).toBe(audioContainerFolder());
    expect(block).toMatch(/^\s*file_server\b/m);
    expect(block).not.toMatch(/\btry_files\b/);
  });

  it("D09-AC-2: the handle serves only paths ending in .mp3 and answers 404 otherwise", () => {
    const { block } = audioHandle();
    // named matchers: `@name path *.mp3`, or `@name { ... }`
    const matchers = new Map<string, string>();
    for (const m of block.matchAll(/^\s*(@[\w-]+)\s*(?:\{([^}]*)\}|([^\n]*))/gm)) {
      matchers.set(m[1]!, m[2] ?? m[3] ?? "");
    }
    const mp3 = (body: string) => /\.mp3(\$|["')\s]|$)/m.test(body);
    const positive = [...matchers].filter(([, b]) => mp3(b) && !/\bnot\b/.test(b)).map(([n]) => n);
    const negative = [...matchers].filter(([, b]) => mp3(b) && /\bnot\b/.test(b)).map(([n]) => n);
    const is404 = /\b404\b/;
    const lines = block.split("\n");
    const limitedFileServer = positive.some((n) =>
      lines.some((l) => new RegExp(`^\\s*(file_server|handle|route)\\s+${n}\\b`).test(l)),
    );
    const bare404 = lines.some((l) => /^\s*(error|respond)\b/.test(l) && !/@/.test(l) && is404.test(l));
    const negative404 = negative.some((n) =>
      lines.some((l) => new RegExp(`^\\s*(error|respond)\\s+${n}\\b`).test(l) && is404.test(l)),
    );
    expect(limitedFileServer || negative404, "file_server is limited to paths ending in .mp3").toBe(true);
    expect(bare404 || negative404, "everything else answers 404").toBe(true);
  });
});
