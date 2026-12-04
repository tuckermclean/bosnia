import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const path = fileURLToPath(new URL("../../.github/workflows/release.yml", import.meta.url));
const raw = readFileSync(path, "utf8");
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const wf: any = parse(raw);

interface Step {
  id?: string;
  uses?: string;
  run?: string;
  env?: Record<string, string>;
  with?: Record<string, unknown>;
}

const JOBS = {
  "build-backend": { image: "ljiljan-backend", context: ".", file: "backend/Dockerfile" },
  "build-voice-agent": {
    image: "ljiljan-voice-agent",
    context: "voice-agent",
    file: "voice-agent/Dockerfile",
  },
} as const;

function steps(job: string): Step[] {
  return wf.jobs[job].steps as Step[];
}
function byUses(job: string, prefix: string): Step {
  const s = steps(job).find((x) => x.uses?.startsWith(prefix));
  if (!s) throw new Error(`${job} has no step using ${prefix}`);
  return s;
}
function byId(job: string, id: string): Step {
  const s = steps(job).find((x) => x.id === id);
  if (!s) throw new Error(`${job} has no step with id ${id}`);
  return s;
}

describe("D02 pins: release.yml", () => {
  it("D02-AC-1: runs on pushes to main and v* tags, gated on the ci.yml tests", () => {
    expect(wf.on.push.branches).toContain("main");
    expect(wf.on.push.tags).toContain("v*");
    expect(wf.jobs.test.uses).toBe("./.github/workflows/ci.yml");
    for (const job of Object.keys(JOBS)) {
      expect([wf.jobs[job].needs].flat()).toContain("test");
    }
  });

  it("D02-AC-2: pushes each image to its lowercase GHCR path from the right context and Dockerfile", () => {
    for (const [job, c] of Object.entries(JOBS)) {
      const owner = byId(job, "owner");
      expect(owner.run).toContain("${OWNER,,}");
      expect(owner.env?.OWNER).toBe("${{ github.repository_owner }}");
      const meta = byUses(job, "docker/metadata-action");
      expect(meta.with?.images).toBe(`ghcr.io/\${{ steps.owner.outputs.value }}/${c.image}`);
      const build = byUses(job, "docker/build-push-action");
      expect(build.with?.push).toBe(true);
      expect(build.with?.context).toBe(c.context);
      expect(build.with?.file).toBe(c.file);
      expect(build.with?.tags).toBe("${{ steps.meta.outputs.tags }}");
    }
  });

  it("D02-AC-3: tags with the short sha, latest on the default branch, and semver forms", () => {
    for (const job of Object.keys(JOBS)) {
      const meta = byUses(job, "docker/metadata-action");
      const lines = String(meta.with?.tags)
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean);
      for (const want of [
        "type=sha",
        "type=raw,value=latest,enable={{is_default_branch}}",
        "type=semver,pattern={{version}}",
        "type=semver,pattern={{major}}.{{minor}}",
        "type=semver,pattern={{major}}",
      ]) {
        expect(lines).toContain(want);
      }
    }
  });

  it("D02-AC-4: authenticates to GHCR with GITHUB_TOKEN and only contents:read, packages:write", () => {
    expect(wf.permissions).toEqual({ contents: "read", packages: "write" });
    for (const job of Object.keys(wf.jobs)) {
      expect(wf.jobs[job].permissions).toBeUndefined();
    }
    for (const job of Object.keys(JOBS)) {
      const login = byUses(job, "docker/login-action");
      expect(login.with?.registry).toBe("ghcr.io");
      expect(login.with?.password).toBe("${{ secrets.GITHUB_TOKEN }}");
    }
    const refs = raw.match(/secrets\.[A-Za-z0-9_]+/g) ?? [];
    expect(refs.length).toBeGreaterThan(0);
    expect(new Set(refs)).toEqual(new Set(["secrets.GITHUB_TOKEN"]));
  });
});
