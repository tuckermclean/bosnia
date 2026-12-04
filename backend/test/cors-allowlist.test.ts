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

// ---------------------------------------------------------------------------
// B25: CORS allowed only for the origins in CORS_ORIGINS.
// ---------------------------------------------------------------------------
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { afterEach, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import * as appModule from "../src/app.js";
import { createTestDb, type DbHandle } from "../src/db/client.js";
import { fakeMinter, fakeTranscriber } from "./helpers.js";

type B25BuildOptions = NonNullable<Parameters<typeof appModule.buildApp>[1]>;

const B25_PASSWORD = "hunter2222";
const B25_ALLOWED = ["https://allowed.example", "http://localhost:8081"];
const B25_DISALLOWED = [
  "https://evil.example",
  "http://allowed.example",
  "https://allowed.example:8443",
  "https://sub.allowed.example",
];

const b25Handles: DbHandle[] = [];
const b25Apps: FastifyInstance[] = [];
let b25Counter = 0;

afterEach(async () => {
  for (const a of b25Apps.splice(0)) await a.close();
  for (const h of b25Handles.splice(0)) await h.close();
  vi.unstubAllEnvs();
  vi.resetModules();
});

async function b25MakeApp(options?: Record<string, unknown>): Promise<FastifyInstance> {
  const dbHandle = await createTestDb();
  b25Handles.push(dbHandle);
  const app = appModule.buildApp(
    { db: dbHandle.db, transcriber: fakeTranscriber(""), minter: fakeMinter() },
    options as B25BuildOptions | undefined,
  );
  b25Apps.push(app);
  await app.ready();
  return app;
}

async function b25Register(app: FastifyInstance) {
  b25Counter += 1;
  const email = `cors${b25Counter}@example.com`;
  const r = await app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: { email, password: B25_PASSWORD },
  });
  expect(r.statusCode).toBe(200);
  return { email, accessToken: (r.json() as { accessToken: string }).accessToken };
}

const B25_ACAO = "access-control-allow-origin";
const B25_ACAC = "access-control-allow-credentials";

/** The three plain requests of the spec, with an Origin; returns [label, response]. */
async function b25Requests(app: FastifyInstance, origin: string | undefined, email: string) {
  const headers: Record<string, string> = origin === undefined ? {} : { origin };
  return [
    ["GET /health", await app.inject({ method: "GET", url: "/health", headers }), 200],
    ["GET /api/courses", await app.inject({ method: "GET", url: "/api/courses", headers }), 401],
    [
      "POST /api/auth/login",
      await app.inject({
        method: "POST",
        url: "/api/auth/login",
        headers,
        payload: { email, password: B25_PASSWORD },
      }),
      200,
    ],
  ] as const;
}

function b25Preflight(app: FastifyInstance, origin: string) {
  return app.inject({
    method: "OPTIONS",
    url: "/api/auth/login",
    headers: {
      origin,
      "access-control-request-method": "POST",
      "access-control-request-headers": "authorization, content-type",
    },
  });
}

describe("B25-AC-1: a listed origin is allowed", () => {
  for (const origin of B25_ALLOWED) {
    it(`B25-AC-1: ${origin} gets itself in Access-Control-Allow-Origin on plain requests, no credentials header`, async () => {
      const app = await b25MakeApp({ corsOrigins: B25_ALLOWED });
      const { email } = await b25Register(app);
      for (const [label, res, status] of await b25Requests(app, origin, email)) {
        expect(res.statusCode, label).toBe(status);
        expect(res.headers[B25_ACAO], label).toBe(origin);
        expect(res.headers[B25_ACAC], label).toBeUndefined();
      }
    });

    it(`B25-AC-1: the preflight of ${origin} succeeds with the method and headers allowed`, async () => {
      const app = await b25MakeApp({ corsOrigins: B25_ALLOWED });
      const res = await b25Preflight(app, origin);
      expect(res.statusCode).toBeGreaterThanOrEqual(200);
      expect(res.statusCode).toBeLessThan(300);
      expect(res.headers[B25_ACAO]).toBe(origin);
      expect(String(res.headers["access-control-allow-methods"]).toUpperCase()).toContain("POST");
      const allowHeaders = String(res.headers["access-control-allow-headers"]).toLowerCase();
      expect(allowHeaders).toContain("authorization");
      expect(allowHeaders).toContain("content-type");
      expect(res.headers[B25_ACAC]).toBeUndefined();
    });
  }
});

describe("B25-AC-2: an origin not listed gets no Access-Control-Allow-Origin", () => {
  for (const origin of B25_DISALLOWED) {
    it(`B25-AC-2: ${origin} gets none on plain requests, which are still answered`, async () => {
      const app = await b25MakeApp({ corsOrigins: B25_ALLOWED });
      const { email } = await b25Register(app);
      for (const [label, res, status] of await b25Requests(app, origin, email)) {
        expect(res.statusCode, label).toBe(status);
        expect(res.headers[B25_ACAO], label).toBeUndefined();
        if (label === "GET /health") expect(res.json()).toEqual({ ok: true });
      }
    });

    it(`B25-AC-2: the preflight of ${origin} gets none`, async () => {
      const app = await b25MakeApp({ corsOrigins: B25_ALLOWED });
      const res = await b25Preflight(app, origin);
      expect(res.headers[B25_ACAO]).toBeUndefined();
    });
  }

  it("B25-AC-2: with an empty list no origin is allowed, localhost:8081 included, preflights included", async () => {
    const app = await b25MakeApp({ corsOrigins: [] });
    const { email } = await b25Register(app);
    for (const origin of ["http://localhost:8081", "https://allowed.example", "https://evil.example"]) {
      for (const [label, res, status] of await b25Requests(app, origin, email)) {
        expect(res.statusCode, `${origin} ${label}`).toBe(status);
        expect(res.headers[B25_ACAO], `${origin} ${label}`).toBeUndefined();
      }
      const pre = await b25Preflight(app, origin);
      expect(pre.headers[B25_ACAO], `${origin} preflight`).toBeUndefined();
    }
  });
});

describe("B25-AC-3: no Origin header, and no option", () => {
  it("B25-AC-3: with corsOrigins, requests without Origin are answered 200 and carry no Access-Control-Allow-Origin", async () => {
    const app = await b25MakeApp({ corsOrigins: ["https://allowed.example"] });
    const health = await app.inject({ method: "GET", url: "/health" });
    expect(health.statusCode).toBe(200);
    expect(health.headers[B25_ACAO]).toBeUndefined();

    b25Counter += 1;
    const email = `cors-noorigin${b25Counter}@example.com`;
    const reg = await app.inject({
      method: "POST",
      url: "/api/auth/register",
      payload: { email, password: B25_PASSWORD },
    });
    expect(reg.statusCode).toBe(200);
    expect(reg.headers[B25_ACAO]).toBeUndefined();

    const login = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { email, password: B25_PASSWORD },
    });
    expect(login.statusCode).toBe(200);
    expect(login.headers[B25_ACAO]).toBeUndefined();
    const token = (login.json() as { accessToken: string }).accessToken;

    const me = await app.inject({
      method: "GET",
      url: "/api/auth/me",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(me.statusCode).toBe(200);
    expect(me.headers[B25_ACAO]).toBeUndefined();
  });

  it("B25-AC-3: buildApp(deps) without corsOrigins still echoes any origin", async () => {
    const app = await b25MakeApp();
    const res = await app.inject({
      method: "GET",
      url: "/health",
      headers: { origin: "https://anything.example" },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers[B25_ACAO]).toBe("https://anything.example");
  });
});

describe("B25-AC-4: env.ts reads CORS_ORIGINS into corsOrigins", () => {
  const PG = "postgres://u:p@127.0.0.1:1/x";

  async function load(cors: string | undefined, databaseUrl: string | undefined): Promise<Record<string, unknown>> {
    vi.stubEnv("CORS_ORIGINS", cors as string);
    vi.stubEnv("DATABASE_URL", databaseUrl as string);
    if (cors === undefined) delete process.env.CORS_ORIGINS;
    if (databaseUrl === undefined) delete process.env.DATABASE_URL;
    vi.resetModules();
    return (await import("../src/env.js")) as Record<string, unknown>;
  }

  it("B25-AC-4: a list is trimmed and empty entries are dropped", async () => {
    const m = await load(" https://a.example ,http://localhost:19006,", undefined);
    expect(m.corsOrigins).toEqual(["https://a.example", "http://localhost:19006"]);
  });

  for (const [name, value] of [["unset", undefined], ["empty", ""], ["only empty entries", ","]] as const) {
    it(`B25-AC-4: ${name} without DATABASE_URL is the Expo web dev server`, async () => {
      const m = await load(value, undefined);
      expect(m.corsOrigins).toEqual(["http://localhost:8081"]);
    });

    it(`B25-AC-4: ${name} with DATABASE_URL set is no origin`, async () => {
      const m = await load(value, PG);
      expect(m.corsOrigins).toEqual([]);
    });
  }

  it("B25-AC-4: a set list is the list whatever DATABASE_URL is", async () => {
    expect((await load("https://a.example", PG)).corsOrigins).toEqual(["https://a.example"]);
    expect((await load("https://a.example", undefined)).corsOrigins).toEqual(["https://a.example"]);
  });

  for (const bad of [
    "https://a.example/",
    "https://a.example/app",
    "https://a.example?x=1",
    "*",
    "a.example",
    "ftp://a.example",
    "https://a.example, *",
  ]) {
    it(`B25-AC-4: the import throws an error naming CORS_ORIGINS for ${JSON.stringify(bad)}`, async () => {
      await expect(load(bad, undefined)).rejects.toThrow(/CORS_ORIGINS/);
    });
  }
});

describe("B25-AC-5: the server process builds the app with the corsOrigins of its settings", () => {
  const backendDir = fileURLToPath(new URL("../", import.meta.url));
  const tsx = join(repoRoot, "node_modules/.bin/tsx");
  let child: ChildProcess | undefined;

  afterEach(async () => {
    const c = child;
    child = undefined;
    if (!c || c.pid === undefined) return;
    const exited =
      c.exitCode !== null || c.signalCode !== null
        ? Promise.resolve()
        : new Promise<void>((r) => c.once("exit", () => r()));
    try {
      process.kill(-c.pid, "SIGKILL");
    } catch {
      // the group is already gone
    }
    await exited;
  });

  function freePort(): Promise<number> {
    return new Promise((resolve, reject) => {
      const srv = createServer();
      srv.once("error", reject);
      srv.listen(0, "127.0.0.1", () => {
        const { port } = srv.address() as { port: number };
        srv.close(() => resolve(port));
      });
    });
  }

  async function start(corsOrigins: string): Promise<string> {
    const port = await freePort();
    const base: NodeJS.ProcessEnv = { ...process.env };
    for (const k of [
      "DATABASE_URL",
      "AUTO_SEED",
      "PORT",
      "PGLITE_PATH",
      "JWT_ACCESS_SECRET",
      "JWT_REFRESH_SECRET",
      "CORS_ORIGINS",
    ]) {
      delete base[k];
    }
    child = spawn(tsx, ["src/index.ts"], {
      cwd: backendDir,
      env: {
        ...base,
        GROQ_API_KEY: "",
        LIVEKIT_URL: "",
        LIVEKIT_API_KEY: "",
        LIVEKIT_API_SECRET: "",
        PORT: String(port),
        CORS_ORIGINS: corsOrigins,
      },
      stdio: ["ignore", "ignore", "ignore"],
      detached: true,
    });
    let exited = false;
    child.once("exit", () => {
      exited = true;
    });
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
      if (exited) throw new Error("server exited before listening");
      try {
        const r = await fetch(`http://127.0.0.1:${port}/health`);
        if (r.ok) return `http://127.0.0.1:${port}`;
      } catch {
        // not listening yet
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error("server did not start in time");
  }

  async function acao(base: string, origin: string): Promise<string | null> {
    const r = await fetch(`${base}/health`, { headers: { origin } });
    expect(r.status).toBe(200);
    return r.headers.get(B25_ACAO);
  }

  it("B25-AC-5: started with CORS_ORIGINS set it allows the listed origin and not localhost:8081", async () => {
    const base = await start("https://allowed.example");
    expect(await acao(base, "https://allowed.example")).toBe("https://allowed.example");
    expect(await acao(base, "http://localhost:8081")).toBeNull();
  }, 90_000);

  it("B25-AC-5: started locally with CORS_ORIGINS empty it allows localhost:8081 and no other origin", async () => {
    const base = await start("");
    expect(await acao(base, "http://localhost:8081")).toBe("http://localhost:8081");
    expect(await acao(base, "https://anything.example")).toBeNull();
  }, 90_000);
});

describe("B25-AC-6: the compose stack", () => {
  it("B25-AC-6: the backend service gets CORS_ORIGINS from compose/.env, https://<DOMAIN> by default", () => {
    const compose = readFileSync(join(repoRoot, "compose/compose.yaml"), "utf8");
    expect(compose).toMatch(/^\s*CORS_ORIGINS:\s*["']?\$\{CORS_ORIGINS:-https:\/\/\$\{DOMAIN\}\}["']?\s*$/m);
  });

  it("B25-AC-6: compose/.env.example names CORS_ORIGINS", () => {
    expect(readFileSync(join(repoRoot, "compose/.env.example"), "utf8")).toContain("CORS_ORIGINS");
  });
});

describe("B25-AC-7: the docs", () => {
  const read = (p: string) => readFileSync(join(repoRoot, p), "utf8");

  it("B25-AC-7: the root .env.example has a CORS_ORIGINS= line", () => {
    expect(read(".env.example")).toMatch(/^CORS_ORIGINS=/m);
  });

  it("B25-AC-7: README.md names CORS_ORIGINS and http://localhost:8081", () => {
    const readme = read("README.md");
    expect(readme).toContain("CORS_ORIGINS");
    expect(readme).toContain("http://localhost:8081");
  });

  it("B25-AC-7: DEPLOY.md names CORS_ORIGINS", () => {
    expect(read("DEPLOY.md")).toContain("CORS_ORIGINS");
  });

  it("B25-AC-7: FOLLOWUPS.md no longer contains the CORS allowlist item", () => {
    expect(read("FOLLOWUPS.md")).not.toContain("CORS allowlist");
  });
});
