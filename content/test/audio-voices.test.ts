import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Skill } from "../src/schema.js";
import type { SynthEnv } from "../src/synthesize-audio.js";

const VESNA = "bs-BA-VesnaNeural";
const GORAN = "bs-BA-GoranNeural";

const sampleSkill: Skill = {
  id: "c09-u1-s1",
  order: 1,
  title: "Pozdravi",
  titleEn: "Greetings",
  grammarTip: "Sample grammar tip with č ć đ š ž dž lj nj for hygiene checks.",
  reviewStatus: "unreviewed",
  vocab: [
    { bs: "zdravo", en: "hello" },
    { bs: "hvala", en: "thank you" },
  ],
  lessons: [
    {
      id: "c09-u1-s1-l1",
      order: 1,
      title: "Lekcija",
      exercises: [{ id: "c09-u1-s1-l1-e1", type: "speak", prompt: "Reci", targetPhrase: "Laku noć" }],
    },
  ],
};
const texts = ["zdravo", "hvala", "Laku noć"];

type Entry = { url: string; text: string; voice: string };

describe("C09: lesson audio in a list of voices", () => {
  let tmpDir: string;
  const savedEnv: Record<string, string | undefined> = {};

  beforeEach(async () => {
    for (const name of ["AZURE_TTS_VOICES", "AZURE_TTS_VOICE"]) {
      savedEnv[name] = process.env[name];
      delete process.env[name];
    }
    tmpDir = await mkdtemp(path.join(os.tmpdir(), "C09-voices-"));
    vi.resetModules();
    process.env.CONTENT_DATA_ROOT = tmpDir;
    delete process.env.AZURE_SPEECH_KEY;
    delete process.env.AZURE_SPEECH_REGION;

    const { SKILLS_DIR, skillFilePath } = await import("../src/paths.js");
    await mkdir(SKILLS_DIR, { recursive: true });
    await writeFile(skillFilePath(sampleSkill.id), JSON.stringify(sampleSkill, null, 2), "utf-8");
  });

  afterEach(async () => {
    for (const [name, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    delete process.env.CONTENT_DATA_ROOT;
    await rm(tmpDir, { recursive: true, force: true });
  });

  function makeFetch() {
    const requests: { url: string; init: RequestInit }[] = [];
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      requests.push({ url: String(url), init: init ?? {} });
      return new Response(new Uint8Array([5, 6, 7]), { status: 200 });
    }) as typeof fetch;
    return { requests, fetchImpl };
  }

  // The (voice, text) pairs the requests asked for, read from the SSML.
  function asked(requests: { init: RequestInit }[]): { voice: string; text: string }[] {
    return requests.map((r) => {
      const m = /<voice name="([^"]+)">(.*)<\/voice>/.exec(String(r.init.body));
      return { voice: m?.[1] ?? "?", text: m?.[2] ?? "?" };
    });
  }

  const keyed = { azureKey: "c09-fake-key", azureRegion: "c09region" };

  // `voices` is added to SynthEnv by the node; the assertion keeps this file typechecking before.
  function withVoices(voices: string[], rest: Record<string, unknown>): SynthEnv {
    return { ...rest, voices } as SynthEnv;
  }

  async function readManifest(): Promise<Record<string, Entry>> {
    const { AUDIO_MANIFEST_PATH } = await import("../src/paths.js");
    return JSON.parse(await readFile(AUDIO_MANIFEST_PATH, "utf-8"));
  }

  async function writeManifest(entries: { text: string; voice: string; url: string }[]): Promise<void> {
    const { contentHash } = await import("../src/synthesize-audio.js");
    const { AUDIO_MANIFEST_PATH, AUDIO_DIR } = await import("../src/paths.js");
    await mkdir(AUDIO_DIR, { recursive: true });
    const manifest: Record<string, Entry> = {};
    for (const e of entries) manifest[contentHash(e.text, e.voice)] = e;
    await writeFile(AUDIO_MANIFEST_PATH, JSON.stringify(manifest, null, 2), "utf-8");
  }

  it("C09-AC-1, C09-AC-2: two voices request each text once per voice, write both files, record both entries, audioHash is the first voice's", async () => {
    const { synthesizeAudio, contentHash } = await import("../src/synthesize-audio.js");
    const { AUDIO_DIR, skillFilePath } = await import("../src/paths.js");
    const { requests, fetchImpl } = makeFetch();

    const result = await synthesizeAudio(withVoices([VESNA, GORAN], { ...keyed, fetchImpl }));

    expect(result.synthesized).toBe(texts.length * 2);
    expect(requests).toHaveLength(texts.length * 2);
    const got = asked(requests);
    for (const text of texts) {
      for (const voice of [VESNA, GORAN]) {
        expect(got.filter((g) => g.text === text && g.voice === voice), `${text} ${voice}`).toHaveLength(1);
      }
    }
    const recorded = await readManifest();
    expect(Object.keys(recorded)).toHaveLength(texts.length * 2);
    for (const text of texts) {
      for (const voice of [VESNA, GORAN]) {
        const hash = contentHash(text, voice);
        expect([...(await readFile(path.join(AUDIO_DIR, `${hash}.mp3`)))]).toEqual([5, 6, 7]);
        expect(recorded[hash]).toEqual({ url: `${hash}.mp3`, text, voice });
      }
    }

    const updated: Skill = JSON.parse(await readFile(skillFilePath(sampleSkill.id), "utf-8"));
    expect(updated.vocab.map((v) => v.audioHash)).toEqual(["zdravo", "hvala"].map((t) => contentHash(t, VESNA)));
    const ex = updated.lessons[0]!.exercises[0] as { audioHash?: string };
    expect(ex.audioHash).toBe(contentHash("Laku noć", VESNA));
  });

  it("C09-AC-3: a second keyed run with the same voices sends no request and counts every text and voice as cached", async () => {
    const { synthesizeAudio } = await import("../src/synthesize-audio.js");
    const first = makeFetch();
    await synthesizeAudio(withVoices([VESNA, GORAN], { ...keyed, fetchImpl: first.fetchImpl }));
    expect(first.requests).toHaveLength(texts.length * 2);

    const second = makeFetch();
    const result = await synthesizeAudio(withVoices([VESNA, GORAN], { ...keyed, fetchImpl: second.fetchImpl }));

    expect(second.requests).toHaveLength(0);
    expect(result.synthesized).toBe(0);
    expect(result.cached).toBe(texts.length * 2);
  });

  it("C09-AC-4: files already in the audio folder are adopted without a request, with no entry or a placeholder entry", async () => {
    const { synthesizeAudio, contentHash } = await import("../src/synthesize-audio.js");
    const { AUDIO_DIR } = await import("../src/paths.js");
    const h = (t: string, v: string) => contentHash(t, v);
    await writeManifest([
      ...texts.map((text) => ({ text, voice: VESNA, url: `${h(text, VESNA)}.mp3` })),
      { text: "hvala", voice: GORAN, url: `PLACEHOLDER://${h("hvala", GORAN)}.mp3` },
    ]);
    for (const text of texts) {
      await writeFile(path.join(AUDIO_DIR, `${h(text, VESNA)}.mp3`), Buffer.from([42]));
      await writeFile(path.join(AUDIO_DIR, `${h(text, GORAN)}.mp3`), Buffer.from([43]));
    }
    const { requests, fetchImpl } = makeFetch();

    const result = await synthesizeAudio(withVoices([VESNA, GORAN], { ...keyed, fetchImpl }));

    expect(requests).toHaveLength(0);
    expect(result.synthesized).toBe(0);
    expect(result.cached).toBe(texts.length * 2);
    const recorded = await readManifest();
    for (const text of texts) {
      expect(recorded[h(text, GORAN)], text).toEqual({ url: `${h(text, GORAN)}.mp3`, text, voice: GORAN });
      expect(recorded[h(text, VESNA)]!.url).toBe(`${h(text, VESNA)}.mp3`);
      expect([...(await readFile(path.join(AUDIO_DIR, `${h(text, GORAN)}.mp3`)))]).toEqual([43]);
    }
  });

  describe("C09-AC-5: the environment's list", () => {
    async function voicesOfKeyedRun(): Promise<string[]> {
      const { synthesizeAudio } = await import("../src/synthesize-audio.js");
      const { requests, fetchImpl } = makeFetch();
      const result = await synthesizeAudio({ ...keyed, fetchImpl });
      const got = asked(requests);
      const order: string[] = [];
      for (const g of got) if (!order.includes(g.voice)) order.push(g.voice);
      const perText = new Set(texts.map((t) => got.filter((g) => g.text === t).length));
      expect([...perText]).toEqual([order.length]);
      expect(requests).toHaveLength(texts.length * order.length);
      expect(result.synthesized).toBe(texts.length * order.length);
      const recorded = await readManifest();
      expect(Object.keys(recorded)).toHaveLength(texts.length * order.length);
      expect([...new Set(Object.values(recorded).map((e) => e.voice))].sort()).toEqual([...order].sort());
      return order;
    }

    it("C09-AC-5: AZURE_TTS_VOICES is trimmed, empty items and repeats dropped, order kept", async () => {
      process.env.AZURE_TTS_VOICES = ` ${VESNA} , ${GORAN},,${VESNA}`;
      process.env.AZURE_TTS_VOICE = "bs-BA-SomeoneElseNeural";
      expect(await voicesOfKeyedRun()).toEqual([VESNA, GORAN]);
    });

    it("C09-AC-5: with AZURE_TTS_VOICES unset, AZURE_TTS_VOICE alone", async () => {
      process.env.AZURE_TTS_VOICE = GORAN;
      expect(await voicesOfKeyedRun()).toEqual([GORAN]);
    });

    it("C09-AC-5: with both unset, bs-BA-VesnaNeural alone", async () => {
      expect(await voicesOfKeyedRun()).toEqual([VESNA]);
    });
  });

  it("C09-AC-6: a dry run with two voices sends no request and records a placeholder for each text and voice", async () => {
    const { synthesizeAudio, contentHash } = await import("../src/synthesize-audio.js");
    const { requests, fetchImpl } = makeFetch();

    const result = await synthesizeAudio(withVoices([VESNA, GORAN], { fetchImpl }));

    expect(result.dryRun).toBe(true);
    expect(requests).toHaveLength(0);
    const recorded = await readManifest();
    expect(Object.keys(recorded)).toHaveLength(texts.length * 2);
    for (const text of texts) {
      for (const voice of [VESNA, GORAN]) {
        const hash = contentHash(text, voice);
        expect(recorded[hash]).toEqual({ url: `PLACEHOLDER://${hash}.mp3`, text, voice });
      }
    }
  });

  describe("added after review", () => {
    it("C09-AC-2: with a first voice that is not the default, every audioHash is the first voice's", async () => {
      const { synthesizeAudio, contentHash } = await import("../src/synthesize-audio.js");
      const { skillFilePath } = await import("../src/paths.js");
      const { fetchImpl } = makeFetch();

      await synthesizeAudio(withVoices([GORAN, VESNA], { ...keyed, fetchImpl }));

      const updated: Skill = JSON.parse(await readFile(skillFilePath(sampleSkill.id), "utf-8"));
      expect(updated.vocab.map((v) => v.audioHash)).toEqual(["zdravo", "hvala"].map((t) => contentHash(t, GORAN)));
      const ex = updated.lessons[0]!.exercises[0] as { audioHash?: string };
      expect(ex.audioHash).toBe(contentHash("Laku noć", GORAN));
    });

    it("C09-AC-5: repeats in AZURE_TTS_VOICES are dropped, not counted as cached", async () => {
      process.env.AZURE_TTS_VOICES = ` ${VESNA} , ${GORAN},,${VESNA}`;
      const { synthesizeAudio } = await import("../src/synthesize-audio.js");
      const { fetchImpl } = makeFetch();

      const result = await synthesizeAudio({ ...keyed, fetchImpl });

      expect(result.synthesized).toBe(texts.length * 2);
      expect(result.cached).toBe(0);
    });

    it("C09-AC-6: a dry run does not adopt a file already in the audio folder, it records the placeholder", async () => {
      const { synthesizeAudio, contentHash } = await import("../src/synthesize-audio.js");
      const { AUDIO_DIR } = await import("../src/paths.js");
      await mkdir(AUDIO_DIR, { recursive: true });
      const present = contentHash("hvala", GORAN);
      await writeFile(path.join(AUDIO_DIR, `${present}.mp3`), Buffer.from([42]));
      const { requests, fetchImpl } = makeFetch();

      await synthesizeAudio(withVoices([VESNA, GORAN], { fetchImpl }));

      expect(requests).toHaveLength(0);
      const recorded = await readManifest();
      expect(recorded[present]).toEqual({ url: `PLACEHOLDER://${present}.mp3`, text: "hvala", voice: GORAN });
      expect(Object.keys(recorded)).toHaveLength(texts.length * 2);
    });
  });
});
