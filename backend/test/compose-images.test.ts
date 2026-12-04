import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { parse as parseYaml } from "yaml";

// D11: the compose stack runs the published images by default; compose.build.yaml builds them.
// Read without Docker, key or network. Files are read lazily inside each test, so a missing
// file is a failing case, not a crash of the file.
const composeDir = fileURLToPath(new URL("../../compose/", import.meta.url));
const repoRoot = resolve(composeDir, "..");
const workflowPath = fileURLToPath(new URL("../../.github/workflows/images.yml", import.meta.url));

function yamlOf(path: string): any {
  const doc = parseYaml(readFileSync(path, "utf8"));
  if (!doc || typeof doc !== "object") throw new Error(`${path} is not a mapping`);
  return doc;
}

function svcOf(doc: any, name: string): any {
  const svc = doc.services?.[name];
  if (!svc) throw new Error(`no service ${name}`);
  return svc;
}

describe("D11-AC-1: published images by default", () => {
  it("D11-AC-1: compose.yaml runs backend and voice-agent from ghcr.io with no build; web and postgres as before", () => {
    const doc = yamlOf(resolve(composeDir, "compose.yaml"));
    const backend = svcOf(doc, "backend");
    const voice = svcOf(doc, "voice-agent");
    expect(backend.image).toBe("ghcr.io/${IMAGE_OWNER:-tuckermclean}/ljiljan-backend:${IMAGE_TAG:-latest}");
    expect(voice.image).toBe("ghcr.io/${IMAGE_OWNER:-tuckermclean}/ljiljan-voice-agent:${IMAGE_TAG:-latest}");
    expect(backend, "backend has no build key").not.toHaveProperty("build");
    expect(voice, "voice-agent has no build key").not.toHaveProperty("build");
    expect(svcOf(doc, "web").build, "web still builds").toBeTruthy();
    expect(svcOf(doc, "postgres").image).toBe("postgres:16");
  });
});

describe("D11-AC-2: the build override", () => {
  it("D11-AC-2: compose.build.yaml builds backend and voice-agent with pull_policy build and sets nothing else", () => {
    const doc = yamlOf(resolve(composeDir, "compose.build.yaml"));
    expect(Object.keys(doc.services ?? {}).sort()).toEqual(["backend", "voice-agent"]);
    expect(doc, "no top-level volumes").not.toHaveProperty("volumes");
    expect(doc, "no top-level networks").not.toHaveProperty("networks");
    const expected: Record<string, { context: string; dockerfile: string }> = {
      backend: { context: repoRoot, dockerfile: resolve(repoRoot, "backend/Dockerfile") },
      "voice-agent": { context: resolve(repoRoot, "voice-agent"), dockerfile: resolve(repoRoot, "voice-agent/Dockerfile") },
    };
    for (const [name, want] of Object.entries(expected)) {
      const svc = svcOf(doc, name);
      const b = svc.build;
      expect(b, `${name} build`).toBeTruthy();
      const context = resolve(composeDir, typeof b === "string" ? b : String(b.context ?? "."));
      const df = resolve(context, typeof b === "string" ? "Dockerfile" : String(b.dockerfile ?? "Dockerfile"));
      expect(context, `${name} context`).toBe(want.context);
      expect(df, `${name} dockerfile`).toBe(want.dockerfile);
      expect(existsSync(df), `${name} Dockerfile exists`).toBe(true);
      expect(svc.pull_policy, `${name} pull_policy`).toBe("build");
      expect(Object.keys(svc).sort(), `${name} sets only build and pull_policy`).toEqual(["build", "pull_policy"]);
    }
  });
});

describe("D11-AC-3: .env.example settings", () => {
  it("D11-AC-3: names IMAGE_OWNER=tuckermclean, IMAGE_TAG unset and a commented COMPOSE_FILE line", () => {
    const text = readFileSync(resolve(composeDir, ".env.example"), "utf8");
    const lines = text.split(/\r?\n/);
    expect(lines.some((l) => /^IMAGE_OWNER=tuckermclean\s*$/.test(l)), "IMAGE_OWNER=tuckermclean").toBe(true);
    const tag = lines.filter((l) => /^\s*#?\s*IMAGE_TAG=/.test(l));
    expect(tag.length, "IMAGE_TAG is named").toBeGreaterThan(0);
    for (const l of tag) {
      expect(/^\s*#/.test(l) || /^IMAGE_TAG=\s*$/.test(l), `IMAGE_TAG is commented out or empty: ${l}`).toBe(true);
    }
    expect(
      lines.some((l) => /^\s*#\s*COMPOSE_FILE=compose\.yaml:compose\.build\.yaml\s*$/.test(l)),
      "a commented-out COMPOSE_FILE=compose.yaml:compose.build.yaml line",
    ).toBe(true);
    expect(
      lines.some((l) => /^\s*COMPOSE_FILE=/.test(l)),
      "COMPOSE_FILE is not set uncommented",
    ).toBe(false);
  });
});

describe("D11-AC-4: the CI boot builds", () => {
  it("D11-AC-4: compose-stack writes COMPOSE_FILE with the override into compose/.env and pulls no image", () => {
    const wf = yamlOf(workflowPath);
    const job = wf.jobs?.["compose-stack"];
    expect(job, "a compose-stack job").toBeTruthy();
    const steps: any[] = job.steps ?? [];
    const want = "compose.yaml:compose.build.yaml";
    const writer = steps.find((s) => typeof s.run === "string" && /cp\s+\.env\.example\s+\.env/.test(s.run));
    expect(writer, "a step that writes compose/.env").toBeTruthy();
    const inRun = new RegExp(`COMPOSE_FILE[=\\s"']+${want.replace(/\./g, "\\.")}`).test(writer.run);
    const inEnv = writer.env?.COMPOSE_FILE === want || job.env?.COMPOSE_FILE === want;
    expect(inRun || inEnv, `COMPOSE_FILE=${want} is written to compose/.env (or set by env)`).toBe(true);
    for (const s of steps) {
      const run = String(s.run ?? "")
        .split(/\r?\n/)
        .filter((l) => !/^\s*#/.test(l))
        .join("\n");
      expect(run, `step "${s.name}" runs docker compose pull`).not.toMatch(/docker[ -]compose\b[^\n]*\bpull\b/);
      expect(run, `step "${s.name}" passes --pull always`).not.toMatch(/--pull[ =]always/);
    }
  });
});
