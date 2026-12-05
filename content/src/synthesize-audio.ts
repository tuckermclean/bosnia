/**
 * Stage 4: batch-synthesize bs-BA reference audio for every vocab item and
 * every listen_choose/speak targetPhrase, and the Bosnian strings of the
 * multiple_choice (prompt, and the choices unless translationDirection is
 * "bs->en"), word_bank (choices and answer) and match_pairs (each pair's bs,
 * never en) exercises, by exact text, via Azure Neural TTS. Those other
 * exercises get no audioHash.
 *
 * Content-hashed: hash = sha256(text + "|" + voice). Writes mp3s to
 * audio-out/<hash>.mp3 and a manifest.json of { [hash]: { url, text, voice } },
 * one entry per text and per voice. The voices are read at run time from
 * AZURE_TTS_VOICES (comma-separated), else AZURE_TTS_VOICE, else bs-BA-VesnaNeural;
 * "audioHash" stamps the first voice's hash. A keyed run adopts a file already in
 * audio-out/ for a pair with no entry or a placeholder entry, without a request.
 * The manifest records file names ("<hash>.mp3"), not URLs: the seed builds
 * the URLs from AUDIO_BASE_URL. A text never synthesized is recorded as
 * "PLACEHOLDER://<hash>.mp3". A keyed run adopts, without a request, a pair with
 * no entry or a placeholder entry whose file is already in audio-out/, and
 * synthesizes the other placeholder entries and the entries whose file is
 * missing from audio-out/ (an older
 * "audio-out/<file>" url counts as the file name); other texts are cached, so
 * reruns are cheap. Also stamps the resolved hash back onto
 * the vocab item / exercise ("audioHash") in the source-of-truth skill files,
 * then reassembles course.json so both stay in sync.
 *
 * If AZURE_SPEECH_KEY (or AZURE_SPEECH_REGION) is absent, runs in dry-run
 * mode: still computes hashes and writes the manifest with placeholder URLs,
 * logs what would be synthesized, and never throws or hits the network.
 */
import { createHash } from "node:crypto";
import { access, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { AudioManifestSchema, SkillSchema, type AudioManifest } from "./schema.js";
import { assembleCourse } from "./generate.js";
import { AUDIO_DIR, AUDIO_MANIFEST_PATH, SKILLS_DIR } from "./paths.js";

/** The lesson audio's voices, read at run time: AZURE_TTS_VOICES (comma-separated), else AZURE_TTS_VOICE, else Vesna. */
function voicesFromEnv(): string[] {
  const list = (process.env.AZURE_TTS_VOICES ?? "")
    .split(",")
    .map((v) => v.trim())
    .filter((v) => v !== "");
  if (list.length > 0) return [...new Set(list)];
  return [process.env.AZURE_TTS_VOICE || "bs-BA-VesnaNeural"];
}

export function contentHash(text: string, voice: string): string {
  return createHash("sha256").update(`${text}|${voice}`).digest("hex");
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

async function loadManifest(): Promise<AudioManifest> {
  try {
    const raw = JSON.parse(await readFile(AUDIO_MANIFEST_PATH, "utf-8"));
    return AudioManifestSchema.parse(raw);
  } catch {
    return {};
  }
}

export interface SynthEnv {
  azureKey?: string;
  azureRegion?: string;
  fetchImpl?: typeof fetch;
  /** Overrides the voices read from AZURE_TTS_VOICES / AZURE_TTS_VOICE. */
  voices?: string[];
}

async function synthOne(
  hash: string,
  text: string,
  voice: string,
  env: SynthEnv,
): Promise<{ url: string }> {
  if (!env.azureKey || !env.azureRegion) {
    console.log(`[dry-run] would synthesize "${text}" (${voice}) -> ${hash}.mp3`);
    return { url: `PLACEHOLDER://${hash}.mp3` };
  }

  const doFetch = env.fetchImpl ?? fetch;
  const ssml = `<speak version="1.0" xml:lang="bs-BA"><voice name="${voice}">${escapeXml(text)}</voice></speak>`;
  const res = await doFetch(
    `https://${env.azureRegion}.tts.speech.microsoft.com/cognitiveservices/v1`,
    {
      method: "POST",
      headers: {
        "Ocp-Apim-Subscription-Key": env.azureKey,
        "Content-Type": "application/ssml+xml",
        "X-Microsoft-OutputFormat": "audio-24khz-48kbitrate-mono-mp3",
        "User-Agent": "ljiljan-content-pipeline",
      },
      body: ssml,
    },
  );
  if (!res.ok) {
    throw new Error(`Azure TTS request failed (${res.status}): ${await res.text()}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  const fileName = `${hash}.mp3`;
  await writeFile(path.join(AUDIO_DIR, fileName), buf);
  return { url: fileName };
}

export interface SynthesizeResult {
  manifest: AudioManifest;
  synthesized: number;
  cached: number;
  dryRun: boolean;
}

export async function synthesizeAudio(envOverride?: SynthEnv): Promise<SynthesizeResult> {
  const env: SynthEnv = envOverride ?? {
    azureKey: process.env.AZURE_SPEECH_KEY,
    azureRegion: process.env.AZURE_SPEECH_REGION,
  };
  const dryRun = !(env.azureKey && env.azureRegion);
  const voices = env.voices && env.voices.length > 0 ? env.voices : voicesFromEnv();

  await mkdir(AUDIO_DIR, { recursive: true });
  const manifest = await loadManifest();

  let files: string[] = [];
  try {
    files = (await readdir(SKILLS_DIR)).filter((f) => f.endsWith(".json"));
  } catch {
    files = [];
  }

  let synthesized = 0;
  let cached = 0;

  const handled = new Set<string>();
  const fileExists = async (url: string): Promise<boolean> => {
    const name = url.startsWith("audio-out/") ? url.slice("audio-out/".length) : url;
    if (!/^[^/\\:]+$/.test(name)) return false;
    try {
      await access(path.join(AUDIO_DIR, name));
      return true;
    } catch {
      return false;
    }
  };

  // One manifest entry per text and voice; returns the first voice's hash.
  const ensure = async (text: string): Promise<string> => {
    for (const voice of voices) {
      const hash = contentHash(text, voice);
      const existing = manifest[hash];
      if (handled.has(hash) || (existing && (dryRun || (await fileExists(existing.url))))) {
        cached += 1;
        continue;
      }
      handled.add(hash);
      if (!dryRun && (!existing || existing.url.startsWith("PLACEHOLDER://")) && (await fileExists(`${hash}.mp3`))) {
        manifest[hash] = { url: `${hash}.mp3`, text, voice };
        cached += 1;
        continue;
      }
      const { url } = await synthOne(hash, text, voice, env);
      manifest[hash] = { url, text, voice };
      synthesized += 1;
    }
    return contentHash(text, voices[0]!);
  };

  for (const file of files) {
    const filePath = path.join(SKILLS_DIR, file);
    const skill = SkillSchema.parse(JSON.parse(await readFile(filePath, "utf-8")));
    let changed = false;

    for (const v of skill.vocab) {
      const hash = await ensure(v.bs);
      if (v.audioHash !== hash) {
        v.audioHash = hash;
        changed = true;
      }
    }

    for (const sentence of skill.sentences ?? []) {
      const hash = await ensure(sentence.bs);
      if (sentence.audioHash !== hash) {
        sentence.audioHash = hash;
        changed = true;
      }
    }

    for (const lesson of skill.lessons) {
      for (const ex of lesson.exercises) {
        if (ex.type !== "listen_choose" && ex.type !== "speak") continue;
        const hash = await ensure(ex.targetPhrase);
        if (ex.audioHash !== hash) {
          ex.audioHash = hash;
          changed = true;
        }
      }
    }

    // The Bosnian strings of the other exercises: recorded by exact text, no audioHash stamped.
    for (const lesson of skill.lessons) {
      for (const ex of lesson.exercises) {
        if (ex.type === "multiple_choice") {
          await ensure(ex.prompt);
          if (ex.translationDirection !== "bs->en") {
            for (const c of ex.choices) await ensure(c);
          }
        } else if (ex.type === "word_bank") {
          for (const c of ex.choices) await ensure(c);
          await ensure(ex.answer);
        } else if (ex.type === "match_pairs") {
          for (const p of ex.pairs) await ensure(p.bs);
        }
      }
    }

    if (changed) {
      await writeFile(filePath, `${JSON.stringify(skill, null, 2)}\n`, "utf-8");
    }
  }

  await writeFile(AUDIO_MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`, "utf-8");

  // Keep the assembled course.json's audioHash fields in sync, if a blueprint
  // (and therefore an assemblable course) exists yet.
  try {
    await assembleCourse();
  } catch {
    // No blueprint/course yet — fine, audio can run before generate in tests.
  }

  return { manifest, synthesized, cached, dryRun };
}

async function main() {
  const result = await synthesizeAudio();
  console.log(
    `Audio ${result.dryRun ? "dry-run" : "synthesis"} complete: ${result.synthesized} new, ${result.cached} already cached. Manifest -> ${AUDIO_MANIFEST_PATH}`,
  );
  if (result.dryRun) {
    console.log("AZURE_SPEECH_KEY / AZURE_SPEECH_REGION not set — wrote placeholder URLs only.");
  }
}

const isMain = process.argv[1] && import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  main().catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
}
