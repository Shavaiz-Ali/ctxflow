import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import {
  Conflict,
  confirmsAbsence,
  finish,
  type Release,
  type Visibility,
} from "../scripts/release-recovery.ts";

const candidate = {
  title: "Example",
  tag: "v0.9.0-beta.3",
  commit: "approved",
  assets: { "candidate.tgz": "abc", SHA256SUMS: "def" },
};
function fixture(...results: (Visibility | Error)[]) {
  let release: Release | undefined;
  return {
    tagCommit: vi.fn(async () => candidate.commit),
    registry: vi.fn(async () => {
      const value = results.shift() ?? "pending";
      if (value instanceof Error) throw value;
      return value;
    }),
    github: vi.fn(async () => release),
    publish: vi.fn(() => {}),
    create: vi.fn(() => {
      release = {
        name: candidate.title,
        tag_name: candidate.tag,
        prerelease: true,
        draft: false,
        assets: [],
      };
    }),
    upload: vi.fn((name: string) => {
      release?.assets.push({
        name,
        state: "uploaded",
        digest:
          "sha256:" + candidate.assets[name as keyof typeof candidate.assets],
      });
    }),
    wait: vi.fn(async () => {}),
  };
}

it("resolves acceptance after timeout and delays without issuing a second request", async () => {
  const io = fixture(
    "absent",
    new Error("503"),
    "absent",
    "pending",
    "verified",
    "verified",
  );
  io.publish.mockImplementation(() => {
    throw new Error("timed out");
  });
  await finish(candidate, io, true);
  await finish(candidate, io, false);
  expect(io.publish).toHaveBeenCalledTimes(1);
  expect(io.create).toHaveBeenCalledTimes(1);
  expect(io.upload).toHaveBeenCalledTimes(2);
});
it("reuses matching assets after a partial upload", async () => {
  const io = fixture("verified", "verified");
  io.create();
  io.upload("candidate.tgz");
  await finish(candidate, io, true);
  await finish(candidate, io, false);
  expect(io.upload.mock.calls.map(([name]) => name)).toEqual([
    "candidate.tgz",
    "SHA256SUMS",
  ]);
  expect(io.publish).not.toHaveBeenCalled();
});
it("fails closed on unknown registry, exhausted visibility, identity, tag and asset errors", async () => {
  for (const io of [
    fixture(new Error("401"), "absent"),
    fixture(new Error("429")),
    fixture(new Conflict("wrong bytes")),
  ]) {
    await expect(finish(candidate, io, true)).rejects.toThrow();
    expect(io.publish).not.toHaveBeenCalled();
    expect(io.create).not.toHaveBeenCalled();
  }
  const lost = fixture("absent");
  await expect(finish(candidate, lost, true)).rejects.toThrow(/pending/);
  expect(lost.publish).toHaveBeenCalledTimes(1);
  const changed = fixture("absent");
  changed.tagCommit.mockResolvedValue("wrong");
  await expect(finish(candidate, changed, true)).rejects.toThrow(/tag/);
  expect(changed.publish).not.toHaveBeenCalled();
  const conflict = fixture("verified");
  conflict.create();
  conflict.upload("candidate.tgz");
  await expect(
    finish(
      { ...candidate, assets: { "candidate.tgz": "different" } },
      conflict,
      true,
    ),
  ).rejects.toThrow(/asset/);
  expect(conflict.upload).toHaveBeenCalledTimes(1);
});
it("serializes protected writes and pins provenance and local archive arguments", () => {
  const workflow = readFileSync(".github/workflows/release.yml", "utf8");
  expect(workflow).toContain(
    "group: getctxflow-cli-${{ inputs.tag || github.run_id }}",
  );
  expect(workflow).toContain("cancel-in-progress: false");
  expect(workflow).toContain("environment: npm-beta");
  const script = readFileSync("scripts/finalize-beta.ts", "utf8");
  expect(script).toMatch(/"publish",\s*archive,/);
  expect(script).toContain('"--provenance"');
  expect(script).toContain('"--fetch-retries=0"');
  expect(script).not.toContain("--clobber");
});

it("accepts only the registry's exact absent-version response", () => {
  const version = "0.9.0-beta.3";
  expect(confirmsAbsence(404, "version not found: " + version, version)).toBe(
    true,
  );
  for (const code of [401, 403, 429, 500])
    expect(
      confirmsAbsence(code, "version not found: " + version, version),
    ).toBe(false);
  expect(confirmsAbsence(404, { error: "proxy" }, version)).toBe(false);
  expect(confirmsAbsence(404, "version not found: 0.1.0", version)).toBe(false);
});
it("never submits on a rerun and can recover a failed GitHub upload", async () => {
  const absent = fixture("absent");
  await expect(finish(candidate, absent, false)).rejects.toThrow(
    /protected publish job/,
  );
  expect(absent.publish).not.toHaveBeenCalled();
  const io = fixture("verified", "verified");
  io.upload.mockImplementationOnce(() => {
    throw new Error("timeout");
  });
  await expect(finish(candidate, io, false)).rejects.toThrow(
    /GitHub finalization pending/,
  );
  await finish(candidate, io, false);
  expect(io.create).toHaveBeenCalledTimes(1);
  expect(io.publish).not.toHaveBeenCalled();
});
