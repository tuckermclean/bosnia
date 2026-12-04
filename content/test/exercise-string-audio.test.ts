import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Skill } from "../src/schema.js";
import type { SynthEnv } from "../src/synthesize-audio.js";

const VESNA = "bs-BA-VesnaNeural";
const GORAN = "bs-BA-GoranNeural";
const VOICES = [VESNA, GORAN];

const sampleSkill: Skill = {
  id: "c10-u1-s1",
  order: 1,
  title: "Pozdravi",
  titleEn: "Greetings",
  grammarTip: "Sample grammar tip with č ć đ š ž dž lj nj for hygiene checks.",
  reviewStatus: "unreviewed",
  vocab: [
    { bs: "zdravo", en: "hello" },
    { bs: "hvala", en: "thank you" },
    { bs: "Koliko košta?", en: "How much is it?" },
  ],
  lessons: [
    {
      id: "c10-u1-s1-l1",
      order: 1,
      title: "Lekcija",
      exercises: [
        { id: "c10-u1-s1-l1-e1", type: "speak", prompt: "Reci", targetPhrase: "Laku noć" },
        {
          id: "c10-u1-s1-l1-e2",
          type: "multiple_choice",
          translationDirection: "en->bs",
          prompt: "Kako se kaže 'hello'?",
          answer: "zdravo",
          choices: ["zdravo", "molim", "dobar dan"],
        },
        {
          id: "c10-u1-s1-l1-e3",
          type: "multiple_choice",
          translationDirection: "bs->en",
          prompt: "Šta znači 'hvala'?",
          answer: "thank you",
          choices: ["thank you", "please"],
        },
        {
          id: "c10-u1-s1-l1-e4",
          type: "word_bank",
          prompt: "Sastavi rečenicu",
          answer: "Koliko košta",
          choices: ["Koliko", "košta", "je"],
        },
        {
          id: "c10-u1-s1-l1-e5",
          type: "match_pairs",
          prompt: "Spoji parove",
          pairs: [
            { bs: "zdravo", en: "hello" },
            { bs: "jedan", en: "one" },
          ],
        },
      ],
    },
  ],
};

// The distinct texts the run must record, in each voice.
const recordedTexts = [
  "zdravo",
  "hvala",
  "Koliko košta?",
  "Laku noć",
  "Kako se kaže 'hello'?",
  "Šta znači 'hvala'?",
  "molim",
  "dobar dan",
  "Koliko",
  "košta",
  "je",
  "Koliko košta",
  "jedan",
];
const notRecorded = ["thank you", "please", "hello", "one", "Reci", "Sastavi rečenicu", "Spoji parove"];

type Entry = { url: string; text: string; voice: string };

describe("C10: every Bosnian string of the exercises is recorded", () => {
  let tmpDir: string;
  const savedEnv: Record<string, string | undefined> = {};

  beforeEach(async () => {
    for (const name of ["AZURE_TTS_VOICES", "AZURE_TTS_VOICE"]) {
      savedEnv[name] = process.env[name];
      delete process.env[name];
    }
    tmpDir = await mkdtemp(path.join(os.tmpdir(), "C10-strings-"));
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

  // The module writes the text XML-escaped (' is &apos;), so read it back unescaped.
  function unescapeXml(s: string): string {
    return s
      .replace(/&apos;/g, "'")
      .replace(/&quot;/g, '"')
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&amp;/g, "&");
  }

  // The (voice, text) pairs the requests asked for, read from the SSML.
  function asked(requests: { init: RequestInit }[]): { voice: string; text: string }[] {
    return requests.map((r) => {
      const m = /<voice name="([^"]+)">(.*)<\/voice>/.exec(String(r.init.body));
      return { voice: m?.[1] ?? "?", text: unescapeXml(m?.[2] ?? "?") };
    });
  }

  const keyed = { azureKey: "c10-fake-key", azureRegion: "c10region" };

  function withVoices(rest: Record<string, unknown>): SynthEnv {
    return { ...rest, voices: VOICES } as SynthEnv;
  }

  async function readManifest(): Promise<Record<string, Entry>> {
    const { AUDIO_MANIFEST_PATH } = await import("../src/paths.js");
    return JSON.parse(await readFile(AUDIO_MANIFEST_PATH, "utf-8"));
  }

  it("C10-AC-1, C10-AC-2: every string, every voice, each text requested once per voice", async () => {
    const { synthesizeAudio, contentHash } = await import("../src/synthesize-audio.js");
    const { AUDIO_DIR } = await import("../src/paths.js");
    const { requests, fetchImpl } = makeFetch();

    const result = await synthesizeAudio(withVoices({ ...keyed, fetchImpl }));

    const recorded = await readManifest();
    for (const text of recordedTexts) {
      for (const voice of VOICES) {
        const hash = contentHash(text, voice);
        expect(recorded[hash], `${text} ${voice}`).toEqual({ url: `${hash}.mp3`, text, voice });
        expect([...(await readFile(path.join(AUDIO_DIR, `${hash}.mp3`)))], `${text} ${voice} file`).toEqual([5, 6, 7]);
      }
    }
    expect(Object.keys(recorded)).toHaveLength(recordedTexts.length * 2);
    const texts = Object.values(recorded).map((e) => e.text);
    for (const text of notRecorded) expect(texts, text).not.toContain(text);

    const got = asked(requests);
    for (const text of recordedTexts) {
      for (const voice of VOICES) {
        expect(got.filter((g) => g.text === text && g.voice === voice), `${text} ${voice}`).toHaveLength(1);
      }
    }
    expect(requests).toHaveLength(26);
    expect(result.synthesized).toBe(26);
    expect(result.cached).toBe(4);
  });

  it("C10-AC-3: exact text, Koliko košta and Koliko košta? have their own entries in both voices", async () => {
    const { synthesizeAudio, contentHash } = await import("../src/synthesize-audio.js");
    const { fetchImpl } = makeFetch();

    await synthesizeAudio(withVoices({ ...keyed, fetchImpl }));

    const recorded = await readManifest();
    for (const text of ["Koliko košta", "Koliko košta?"]) {
      for (const voice of VOICES) {
        const hash = contentHash(text, voice);
        expect(recorded[hash], `${text} ${voice}`).toEqual({ url: `${hash}.mp3`, text, voice });
      }
    }
    expect(contentHash("Koliko košta", VESNA)).not.toBe(contentHash("Koliko košta?", VESNA));
  });

  it("C10-AC-4: vocab items and the speak exercise keep the first voice's audioHash, the other exercises get none", async () => {
    const { synthesizeAudio, contentHash } = await import("../src/synthesize-audio.js");
    const { skillFilePath } = await import("../src/paths.js");
    const { fetchImpl } = makeFetch();

    await synthesizeAudio(withVoices({ ...keyed, fetchImpl }));

    const updated: Skill = JSON.parse(await readFile(skillFilePath(sampleSkill.id), "utf-8"));
    expect(updated.vocab.map((v) => v.audioHash)).toEqual(
      ["zdravo", "hvala", "Koliko košta?"].map((t) => contentHash(t, VESNA)),
    );
    const exercises = updated.lessons[0]!.exercises as unknown as Record<string, unknown>[];
    expect(exercises[0]!.audioHash).toBe(contentHash("Laku noć", VESNA));
    for (const ex of exercises.slice(1)) {
      expect("audioHash" in ex, String(ex.id)).toBe(false);
    }
  });

  it("C10-AC-5: a second keyed run makes no request and counts 15 occurrences in 2 voices as cached", async () => {
    const { synthesizeAudio } = await import("../src/synthesize-audio.js");
    await synthesizeAudio(withVoices({ ...keyed, fetchImpl: makeFetch().fetchImpl }));

    const second = makeFetch();
    const result = await synthesizeAudio(withVoices({ ...keyed, fetchImpl: second.fetchImpl }));

    expect(second.requests).toHaveLength(0);
    expect(result.synthesized).toBe(0);
    expect(result.cached).toBe(30);
  });

  it("C10-AC-6: a dry run sends no request and records a placeholder for each string and voice", async () => {
    const { synthesizeAudio, contentHash } = await import("../src/synthesize-audio.js");
    const { requests, fetchImpl } = makeFetch();

    const result = await synthesizeAudio(withVoices({ fetchImpl }));

    expect(result.dryRun).toBe(true);
    expect(requests).toHaveLength(0);
    const recorded = await readManifest();
    for (const text of recordedTexts) {
      for (const voice of VOICES) {
        const hash = contentHash(text, voice);
        expect(recorded[hash], `${text} ${voice}`).toEqual({ url: `PLACEHOLDER://${hash}.mp3`, text, voice });
      }
    }
    expect(Object.keys(recorded)).toHaveLength(recordedTexts.length * 2);
    expect(result.synthesized).toBe(26);
    expect(result.cached).toBe(4);
  });
});
