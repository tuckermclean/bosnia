import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));

// ---------------------------------------------------------------------------
// pin B02-AC-5: env file loading, run in a scratch tree so the real .env files
// are neither read nor written.
// ---------------------------------------------------------------------------
describe("pin B02-AC-5: root .env then backend/.env are loaded without overriding", () => {
  let scratch = "";

  beforeAll(() => {
    scratch = mkdtempSync(join(tmpdir(), "B25-env-"));
    mkdirSync(join(scratch, "backend", "src"), { recursive: true });
    // Copied at test time, so a change to the real file is seen.
    copyFileSync(join(repoRoot, "backend/src/env.ts"), join(scratch, "backend/src/env.ts"));
    symlinkSync(join(repoRoot, "node_modules"), join(scratch, "node_modules"), "dir");
    writeFileSync(
      join(scratch, "probe.ts"),
      `import "./backend/src/env.ts";
const keys = ["B25_ROOT_ONLY", "B25_BACKEND_ONLY", "B25_BOTH", "B25_SHELL"];
console.log(JSON.stringify(Object.fromEntries(keys.map((k) => [k, process.env[k] ?? null]))));
`,
    );
  });

  afterAll(() => {
    if (scratch) rmSync(scratch, { recursive: true, force: true });
  });

  function run(files: { root?: string; backend?: string }, shell: Record<string, string> = {}) {
    rmSync(join(scratch, ".env"), { force: true });
    rmSync(join(scratch, "backend", ".env"), { force: true });
    if (files.root !== undefined) writeFileSync(join(scratch, ".env"), files.root);
    if (files.backend !== undefined) writeFileSync(join(scratch, "backend", ".env"), files.backend);
    const r = spawnSync(
      join(repoRoot, "node_modules/.bin/tsx"),
      [join(scratch, "probe.ts")],
      {
        cwd: scratch,
        encoding: "utf8",
        env: { PATH: process.env.PATH ?? "", HOME: scratch, ...shell },
      },
    );
    expect(r.status, r.stderr).toBe(0);
    return JSON.parse(r.stdout.trim().split("\n").pop()!) as Record<string, string | null>;
  }

  it("pin B02-AC-5: a variable only in the root .env is loaded", () => {
    expect(run({ root: "B25_ROOT_ONLY=from-root\n" }).B25_ROOT_ONLY).toBe("from-root");
  });

  it("pin B02-AC-5: a variable only in backend/.env is loaded", () => {
    expect(run({ backend: "B25_BACKEND_ONLY=from-backend\n" }).B25_BACKEND_ONLY).toBe("from-backend");
  });

  it("pin B02-AC-5: both files are loaded together", () => {
    const v = run({ root: "B25_ROOT_ONLY=r\n", backend: "B25_BACKEND_ONLY=b\n" });
    expect(v.B25_ROOT_ONLY).toBe("r");
    expect(v.B25_BACKEND_ONLY).toBe("b");
  });

  it("pin B02-AC-5: for a key in both files the root value wins", () => {
    const v = run({ root: "B25_BOTH=root\n", backend: "B25_BOTH=backend\n" });
    expect(v.B25_BOTH).toBe("root");
  });

  it("pin B02-AC-5: a shell variable beats both files", () => {
    const v = run(
      { root: "B25_SHELL=root\n", backend: "B25_SHELL=backend\n" },
      { B25_SHELL: "shell" },
    );
    expect(v.B25_SHELL).toBe("shell");
  });

  it("pin B02-AC-5: a missing file is ignored, with one file or none", () => {
    expect(run({}).B25_ROOT_ONLY).toBeNull();
    expect(run({ root: "B25_ROOT_ONLY=x\n" }).B25_BACKEND_ONLY).toBeNull();
    expect(run({ backend: "B25_BACKEND_ONLY=y\n" }).B25_ROOT_ONLY).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// pin D04-AC-1 / D04-AC-2: DEPLOY.md topics and warnings.
// ---------------------------------------------------------------------------
const deploy = readFileSync(join(repoRoot, "DEPLOY.md"), "utf8");

describe("pin D04-AC-1: DEPLOY.md covers the deployment topics", () => {
  const topics: Array<[string, RegExp]> = [
    ["image build", /How images get built/i],
    ["image tags", /sha-<commit>[\s\S]*latest[\s\S]*semver/i],
    ["GHCR access", /GHCR[\s\S]*pull/i],
    ["pull secret", /ghcr-pull-secret/],
    ["manifest order", /Apply the manifests/i],
    ["kubectl apply of kustomization", /kubectl apply -k deploy\//],
    ["the Secret's settings", /DATABASE_URL[\s\S]*JWT_ACCESS_SECRET[\s\S]*GROQ_API_KEY/],
    ["the seed Job", /backend-seed/],
    ["the schema on boot", /on every backend boot/i],
    ["the JWT boot guard", /assertProductionSecretsAreSafe/],
    ["rolling out a new image", /Updating a running deployment/i],
    ["rollout command", /kubectl rollout status/],
  ];
  for (const [name, re] of topics) {
    it(`pin D04-AC-1: covers ${name}`, () => {
      expect(deploy).toMatch(re);
    });
  }
});

describe("pin D04-AC-2: DEPLOY.md carries the two operator warnings", () => {
  it("pin D04-AC-2: never commit the filled-in Secret", () => {
    expect(deploy).toMatch(/backend-secret\.yaml[^\n]*(\n[^\n]*)?[\s\S]{0,200}must never be committed/i);
  });

  it("pin D04-AC-2: replace OWNER in the image references", () => {
    expect(deploy).toMatch(/`OWNER`\s*=\s*your GitHub username/);
    expect(deploy).toContain("ghcr.io/OWNER/ljiljan-backend");
    expect(deploy).toMatch(/lowercase/i);
  });
});
