import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Skill } from "../src/schema.js";

const sampleSkill: Skill = {
  id: "b18-u1-s1",
  order: 1,
  title: "Pozdravi",
  titleEn: "Greetings",
  grammarTip: "Sample grammar tip with č ć đ š ž dž lj nj for hygiene checks.",
  reviewStatus: "unreviewed",
  vocab: [
    { bs: "zdravo", en: "hello" },
    { bs: "hvala", en: "thank you" },
    { bs: "molim", en: "please" },
  ],
  lessons: [
    {
      id: "b18-u1-s1-l1",
      order: 1,
      title: "Lekcija",
      exercises: [
        {
          id: "b18-u1-s1-l1-e1",
          type: "listen_choose",
          prompt: "Poslušaj",
          targetPhrase: "Dobro jutro",
          answer: "Good morning",
          choices: ["Good morning", "Good night"],
        },
        {
          id: "b18-u1-s1-l1-e2",
          type: "speak",
          prompt: "Reci",
          targetPhrase: "Laku noć",
        },
        {
          id: "b18-u1-s1-l1-e3",
          type: "listen_choose",
          prompt: "Poslušaj opet",
          targetPhrase: "Doviđenja",
          answer: "Goodbye",
          choices: ["Goodbye", "Hello"],
        },
        {
          id: "b18-u1-s1-l1-e4",
          type: "multiple_choice",
          prompt: "Kako se kaže hello?",
          answer: "zdravo",
          choices: ["zdravo", "hvala"],
        },
      ],
    },
  ],
};

describe("pin C06: audio synthesis", () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await mkdtemp(path.join(os.tmpdir(), "B18-audio-"));
    vi.resetModules();
    process.env.CONTENT_DATA_ROOT = tmpDir;
    delete process.env.AZURE_SPEECH_KEY;
    delete process.env.AZURE_SPEECH_REGION;

    const { SKILLS_DIR, skillFilePath } = await import("../src/paths.js");
    await mkdir(SKILLS_DIR, { recursive: true });
    await writeFile(skillFilePath(sampleSkill.id), JSON.stringify(sampleSkill, null, 2), "utf-8");
  });

  afterEach(async () => {
    delete process.env.CONTENT_DATA_ROOT;
    await rm(tmpDir, { recursive: true, force: true });
  });

  it("pin C06-AC-5: a keyed run POSTs bs-BA SSML with the key to the region's Azure endpoint and writes <hash>.mp3", async () => {
    const { synthesizeAudio, contentHash } = await import("../src/synthesize-audio.js");
    const { AUDIO_DIR } = await import("../src/paths.js");

    const requests: { url: string; init: RequestInit }[] = [];
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      requests.push({ url: String(url), init: init ?? {} });
      return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 });
    }) as typeof fetch;

    const result = await synthesizeAudio({ azureKey: "b18-fake-key", azureRegion: "b18region", fetchImpl });

    const texts = ["zdravo", "hvala", "molim", "Dobro jutro", "Laku noć", "Doviđenja", "Kako se kaže hello?"];
    expect(result.dryRun).toBe(false);
    expect(result.synthesized).toBe(texts.length);
    expect(requests).toHaveLength(texts.length);
    for (const req of requests) {
      expect(req.url).toBe("https://b18region.tts.speech.microsoft.com/cognitiveservices/v1");
      expect(req.init.method).toBe("POST");
      expect((req.init.headers as Record<string, string>)["Ocp-Apim-Subscription-Key"]).toBe("b18-fake-key");
      expect(String(req.init.body)).toContain("bs-BA");
    }
    const bodies = requests.map((r) => String(r.init.body));
    for (const text of texts) {
      expect(bodies.some((b) => b.includes(`>${text}</voice>`))).toBe(true);
      const bytes = await readFile(path.join(AUDIO_DIR, `${contentHash(text, "bs-BA-VesnaNeural")}.mp3`));
      expect([...bytes]).toEqual([1, 2, 3, 4]);
    }
  });

  it("pin C06-AC-5: a non-OK answer from Azure makes synthesizeAudio reject with the status", async () => {
    const { synthesizeAudio } = await import("../src/synthesize-audio.js");
    const fetchImpl = (async () => new Response("denied", { status: 401 })) as typeof fetch;
    await expect(
      synthesizeAudio({ azureKey: "b18-fake-key", azureRegion: "b18region", fetchImpl }),
    ).rejects.toThrow(/401/);
  });

  it("pin C06-AC-6: every vocab item and every listen_choose/speak exercise gets audioHash, other types none", async () => {
    const { synthesizeAudio, contentHash } = await import("../src/synthesize-audio.js");
    const { skillFilePath } = await import("../src/paths.js");

    await synthesizeAudio();

    const updated: Skill = JSON.parse(await readFile(skillFilePath(sampleSkill.id), "utf-8"));
    const h = (t: string) => contentHash(t, "bs-BA-VesnaNeural");
    expect(updated.vocab.map((v) => v.audioHash)).toEqual(["zdravo", "hvala", "molim"].map(h));
    const exs = updated.lessons[0]!.exercises;
    const byId = (id: string) => exs.find((e) => e.id === id)!;
    expect((byId("b18-u1-s1-l1-e1") as { audioHash?: string }).audioHash).toBe(h("Dobro jutro"));
    expect((byId("b18-u1-s1-l1-e2") as { audioHash?: string }).audioHash).toBe(h("Laku noć"));
    expect((byId("b18-u1-s1-l1-e3") as { audioHash?: string }).audioHash).toBe(h("Doviđenja"));
    expect((byId("b18-u1-s1-l1-e4") as { audioHash?: string }).audioHash).toBeUndefined();
  });
});

describe("pin C01-AC-5: content/README.md documents the pipeline", () => {
  const readmePath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../README.md");

  it("C01-AC-5: names each stage command", async () => {
    const readme = await readFile(readmePath, "utf-8");
    for (const stage of ["blueprint", "generate", "validate", "audio", "export-review", "apply-review"]) {
      expect(readme, stage).toContain(`npm run ${stage}`);
    }
  });

  it("pin C01-AC-5: gives the order for generating the full course", async () => {
    const readme = await readFile(readmePath, "utf-8");
    const at = (cmd: string) => readme.indexOf(`npm run ${cmd} `, readme.indexOf("Generating the full course"));
    const order = ["blueprint", "generate", "validate", "audio", "export-review", "apply-review"].map(at);
    for (const i of order) expect(i).toBeGreaterThan(-1);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("pin C01-AC-5: names the environment variables the pipeline reads", async () => {
    const readme = await readFile(readmePath, "utf-8");
    for (const name of [
      "ANTHROPIC_API_KEY",
      "OPENAI_API_KEY",
      "AZURE_SPEECH_KEY",
      "AZURE_SPEECH_REGION",
      "AZURE_TTS_VOICE",
      "CONTENT_DATA_ROOT",
    ]) {
      expect(readme, name).toContain(name);
    }
  });

  it("pin C01-AC-5: says generated content stays unreviewed until a native speaker signs off", async () => {
    const readme = await readFile(readmePath, "utf-8");
    expect(readme).toMatch(/unreviewed/i);
    expect(readme).toMatch(/native speaker/i);
    expect(readme).toMatch(/signs off/i);
  });
});

describe("B18: the manifest records audio file names", () => {
  let tmpDir: string;
  const voice = "bs-BA-VesnaNeural";
  const texts = ["zdravo", "hvala", "molim", "Dobro jutro", "Laku noć", "Doviđenja", "Kako se kaže hello?"];

  beforeEach(async () => {
    tmpDir = await mkdtemp(path.join(os.tmpdir(), "B18-names-"));
    vi.resetModules();
    process.env.CONTENT_DATA_ROOT = tmpDir;
    delete process.env.AZURE_SPEECH_KEY;
    delete process.env.AZURE_SPEECH_REGION;

    const { SKILLS_DIR, skillFilePath } = await import("../src/paths.js");
    await mkdir(SKILLS_DIR, { recursive: true });
    await writeFile(skillFilePath(sampleSkill.id), JSON.stringify(sampleSkill, null, 2), "utf-8");
  });

  afterEach(async () => {
    delete process.env.CONTENT_DATA_ROOT;
    await rm(tmpDir, { recursive: true, force: true });
  });

  function makeFetch() {
    const requests: { url: string; init: RequestInit }[] = [];
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      requests.push({ url: String(url), init: init ?? {} });
      return new Response(new Uint8Array([7, 8, 9]), { status: 200 });
    }) as typeof fetch;
    return { requests, fetchImpl };
  }

  const keyed = { azureKey: "b18-fake-key", azureRegion: "b18region" };

  async function readManifest(): Promise<Record<string, { url: string; text: string; voice: string }>> {
    const { AUDIO_MANIFEST_PATH } = await import("../src/paths.js");
    return JSON.parse(await readFile(AUDIO_MANIFEST_PATH, "utf-8"));
  }

  async function writeManifest(entries: Record<string, string>): Promise<void> {
    const { contentHash } = await import("../src/synthesize-audio.js");
    const { AUDIO_MANIFEST_PATH, AUDIO_DIR } = await import("../src/paths.js");
    await mkdir(AUDIO_DIR, { recursive: true });
    const manifest: Record<string, { url: string; text: string; voice: string }> = {};
    for (const [text, url] of Object.entries(entries)) {
      manifest[contentHash(text, voice)] = { url, text, voice };
    }
    await writeFile(AUDIO_MANIFEST_PATH, JSON.stringify(manifest, null, 2), "utf-8");
  }

  it("B18-AC-1: a keyed run writes <hash>.mp3 and records each url as the bare file name", async () => {
    const { synthesizeAudio, contentHash } = await import("../src/synthesize-audio.js");
    const { AUDIO_DIR } = await import("../src/paths.js");
    const { requests, fetchImpl } = makeFetch();

    const result = await synthesizeAudio({ ...keyed, fetchImpl });

    expect(result.synthesized).toBe(texts.length);
    expect(requests).toHaveLength(texts.length);
    const recorded = await readManifest();
    for (const text of texts) {
      const hash = contentHash(text, voice);
      const bytes = await readFile(path.join(AUDIO_DIR, `${hash}.mp3`));
      expect([...bytes]).toEqual([7, 8, 9]);
      expect(recorded[hash]!.url).toBe(`${hash}.mp3`);
      expect(result.manifest[hash]!.url).toBe(`${hash}.mp3`);
    }
  });

  it("B18-AC-2: placeholders are synthesized and recorded with their file name", async () => {
    const { synthesizeAudio, contentHash } = await import("../src/synthesize-audio.js");
    const { AUDIO_DIR } = await import("../src/paths.js");
    const entries: Record<string, string> = {};
    for (const text of texts) entries[text] = `PLACEHOLDER://${contentHash(text, voice)}.mp3`;
    await writeManifest(entries);
    const { requests, fetchImpl } = makeFetch();

    const result = await synthesizeAudio({ ...keyed, fetchImpl });

    expect(requests).toHaveLength(texts.length);
    expect(result.synthesized).toBe(texts.length);
    expect(result.cached).toBe(2);
    const recorded = await readManifest();
    for (const text of texts) {
      const hash = contentHash(text, voice);
      expect(recorded[hash]!.url).toBe(`${hash}.mp3`);
      expect([...(await readFile(path.join(AUDIO_DIR, `${hash}.mp3`)))]).toEqual([7, 8, 9]);
    }
  });

  it("B18-AC-2: missing files are synthesized, entries whose file exists are cached without a request", async () => {
    const { synthesizeAudio, contentHash } = await import("../src/synthesize-audio.js");
    const { AUDIO_DIR } = await import("../src/paths.js");
    const h = (t: string) => contentHash(t, voice);
    await writeManifest({
      zdravo: `${h("zdravo")}.mp3`, // file name, file exists
      hvala: `audio-out/${h("hvala")}.mp3`, // older path, file exists
      molim: `${h("molim")}.mp3`, // file name, file missing
      "Dobro jutro": `audio-out/${h("Dobro jutro")}.mp3`, // older path, file missing
      "Laku noć": `${h("Laku noć")}.mp3`, // file name, file exists
      Doviđenja: `${h("Doviđenja")}.mp3`, // file name, file missing
    });
    for (const text of ["zdravo", "hvala", "Laku noć"]) {
      await writeFile(path.join(AUDIO_DIR, `${h(text)}.mp3`), Buffer.from([42]));
    }
    const { requests, fetchImpl } = makeFetch();

    const result = await synthesizeAudio({ ...keyed, fetchImpl });

    const bodies = requests.map((r) => String(r.init.body));
    expect(requests).toHaveLength(4);
    expect(result.synthesized).toBe(4);
    expect(result.cached).toBe(5);
    for (const text of ["molim", "Dobro jutro", "Doviđenja"]) {
      expect(bodies.some((b) => b.includes(`>${text}</voice>`)), text).toBe(true);
    }
    for (const text of ["zdravo", "hvala", "Laku noć"]) {
      expect(bodies.some((b) => b.includes(`>${text}</voice>`)), text).toBe(false);
      expect([...(await readFile(path.join(AUDIO_DIR, `${h(text)}.mp3`)))]).toEqual([42]);
    }
    for (const text of ["molim", "Dobro jutro", "Doviđenja"]) {
      expect([...(await readFile(path.join(AUDIO_DIR, `${h(text)}.mp3`)))]).toEqual([7, 8, 9]);
    }
    const recorded = await readManifest();
    for (const text of ["molim", "Dobro jutro", "Doviđenja"]) {
      expect(recorded[h(text)]!.url).toBe(`${h(text)}.mp3`);
    }
  });

  it("B18-AC-3: a run without the key keeps file-name entries, makes no request, records new texts as placeholders", async () => {
    const { synthesizeAudio, contentHash } = await import("../src/synthesize-audio.js");
    const h = (t: string) => contentHash(t, voice);
    await writeManifest({
      zdravo: `${h("zdravo")}.mp3`,
      hvala: `audio-out/${h("hvala")}.mp3`,
      molim: `PLACEHOLDER://${h("molim")}.mp3`,
    });
    const { requests, fetchImpl } = makeFetch();

    const result = await synthesizeAudio({ fetchImpl });

    expect(result.dryRun).toBe(true);
    expect(requests).toHaveLength(0);
    const recorded = await readManifest();
    expect(recorded[h("zdravo")]!.url).toBe(`${h("zdravo")}.mp3`);
    expect(recorded[h("hvala")]!.url).toBe(`audio-out/${h("hvala")}.mp3`);
    expect(recorded[h("molim")]!.url).toBe(`PLACEHOLDER://${h("molim")}.mp3`);
    for (const text of ["Dobro jutro", "Laku noć", "Doviđenja"]) {
      expect(recorded[h(text)]!.url).toBe(`PLACEHOLDER://${h(text)}.mp3`);
    }
    expect(result.synthesized).toBe(4);
  });
});
