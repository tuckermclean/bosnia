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
