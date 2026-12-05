import { describe, it, expect } from "vitest";

// The module is loaded lazily so that, before it exists, each settings case fails on its own line.
type Env = Record<string, string | undefined>;
const SETTINGS_MODULE = "../src/learning-settings.js";
async function loadSettings(env: Env) {
  const mod = (await import(/* @vite-ignore */ SETTINGS_MODULE)) as {
    loadLearningSettings: (env: Env) => Record<string, unknown>;
  };
  return mod.loadLearningSettings(env);
}

describe("settings", () => {
  it("B28-AC-6: no variables give the defaults", async () => {
    const s = await loadSettings({});
    expect(s.sessionLength).toBe(12);
    expect(s.reviewShare).toBe(0.25);
    expect(s.newItems).toBe(4);
    expect(s.completeSessions).toBe(2);
    expect(s.memoryScheme).toBe("leitner");
    expect(s.leitnerIntervalsDays).toEqual([0, 1, 3, 7, 16]);
    expect(["fixed", "sessions"]).toContain(s.lessonMode);
  });

  it("B28-AC-6: each variable is read", async () => {
    const s = await loadSettings({
      LESSON_MODE: "sessions",
      SESSION_LENGTH: "20",
      SESSION_REVIEW_SHARE: "0.5",
      SESSION_NEW_ITEMS: "7",
      SKILL_COMPLETE_SESSIONS: "5",
      MEMORY_SCHEME: "leitner",
      LEITNER_INTERVALS_DAYS: "0,2,4,8,30",
    });
    expect(s.lessonMode).toBe("sessions");
    expect(s.sessionLength).toBe(20);
    expect(s.reviewShare).toBe(0.5);
    expect(s.newItems).toBe(7);
    expect(s.completeSessions).toBe(5);
    expect(s.memoryScheme).toBe("leitner");
    expect(s.leitnerIntervalsDays).toEqual([0, 2, 4, 8, 30]);
    expect((await loadSettings({ LESSON_MODE: "fixed" })).lessonMode).toBe("fixed");
  });

  it("B28-AC-6: the ends of every range are accepted", async () => {
    const lo = await loadSettings({
      SESSION_LENGTH: "4",
      SESSION_REVIEW_SHARE: "0",
      SESSION_NEW_ITEMS: "1",
      SKILL_COMPLETE_SESSIONS: "1",
    });
    expect([lo.sessionLength, lo.reviewShare, lo.newItems, lo.completeSessions]).toEqual([4, 0, 1, 1]);
    const hi = await loadSettings({
      SESSION_LENGTH: "30",
      SESSION_REVIEW_SHARE: "1",
      SESSION_NEW_ITEMS: "10",
      SKILL_COMPLETE_SESSIONS: "10",
    });
    expect([hi.sessionLength, hi.reviewShare, hi.newItems, hi.completeSessions]).toEqual([30, 1, 10, 10]);
  });

  it("B28-AC-6: an empty value takes the default", async () => {
    const s = await loadSettings({
      SESSION_LENGTH: "",
      SESSION_REVIEW_SHARE: "",
      SESSION_NEW_ITEMS: "",
      SKILL_COMPLETE_SESSIONS: "",
      MEMORY_SCHEME: "",
      LEITNER_INTERVALS_DAYS: "",
      LESSON_MODE: "",
    });
    expect(s.sessionLength).toBe(12);
    expect(s.reviewShare).toBe(0.25);
    expect(s.newItems).toBe(4);
    expect(s.completeSessions).toBe(2);
    expect(s.memoryScheme).toBe("leitner");
    expect(s.leitnerIntervalsDays).toEqual([0, 1, 3, 7, 16]);
    expect(["fixed", "sessions"]).toContain(s.lessonMode);
  });

  const invalid: [string, string][] = [
    ["SESSION_LENGTH", "3"],
    ["SESSION_LENGTH", "12.5"],
    ["LESSON_MODE", "adaptive"],
    ["SESSION_REVIEW_SHARE", "2"],
    ["SESSION_REVIEW_SHARE", "NaN"],
    ["MEMORY_SCHEME", "fsrs"],
    ["LEITNER_INTERVALS_DAYS", "0,1,3,7"],
    ["LEITNER_INTERVALS_DAYS", "0,1,-3,7,16"],
  ];
  for (const [name, value] of invalid) {
    it(`B28-AC-6: ${name}=${value} throws an error naming the variable`, async () => {
      await expect(loadSettings({ [name]: value })).rejects.toThrow(name);
    });
  }
});
