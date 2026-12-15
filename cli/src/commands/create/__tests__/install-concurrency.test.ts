// Copyright (c) 2026 Flisk Landscape contributors
// SPDX-License-Identifier: MIT
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CreateAnswers } from "../../../utils/create-plan.js";
import { FliskError } from "../../../utils/errors.js";
import { installServices } from "../install-plan.js";

const localApp: CreateAnswers = {
  name: "shop",
  runtime: "local",
  frontend: "react",
  backend: { language: "python", framework: "fastapi" },
  extras: [],
};

/** How long each fake install takes. Two in a row take twice this; two at once take about this long. */
const INSTALL_MS = 1500;

let dir = "";
let events = "";
let output: string[] = [];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "flisk-create-install-"));
  events = join(dir, "events.log");
  writeFileSync(events, "");
  output = [];
  vi.spyOn(console, "log").mockImplementation((...args) => {
    output.push(args.map(String).join(" "));
  });
  vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
    output.push(String(chunk));
    return true;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

/**
 * Writes a fake package manager: a shell script that logs when it starts and ends, sleeps, and exits with `code`.
 * Each name is its own program, as npm and pip are, so the installer may run them at the same time.
 */
function fakeInstaller(name: string, code = 0): string {
  const path = join(dir, "bin", name);
  mkdirSync(join(dir, "bin"), { recursive: true });
  writeFileSync(
    path,
    `#!/bin/sh\necho "start ${name} $(pwd)" >> "${events}"\nsleep ${INSTALL_MS / 1000}\necho "end ${name}" >> "${events}"\n${code === 0 ? "" : `echo "${name} broke" >&2\n`}exit ${code}\n`,
  );
  chmodSync(path, 0o755);
  return path;
}

function serviceDir(name: string): string {
  mkdirSync(join(dir, name), { recursive: true });
  return name;
}

const lines = () => readFileSync(events, "utf8").split("\n").filter(Boolean);

describe.skipIf(process.platform === "win32")("local service installs (#885)", () => {
  it("installs services with different package managers at the same time", async () => {
    const npm = fakeInstaller("fake-npm");
    const pip = fakeInstaller("fake-pip");

    const started = Date.now();
    await installServices(dir, localApp, [
      { dir: serviceDir("web"), install: `${npm} install`, run: "" },
      { dir: serviceDir("api"), install: `${pip} install -e .`, run: "" },
    ]);
    const elapsed = Date.now() - started;

    // max(A, B), not A + B: both started before either ended.
    expect(
      lines()
        .slice(0, 2)
        .map((line) => line.split(" ")[0]),
    ).toEqual(["start", "start"]);
    expect(elapsed).toBeLessThan(INSTALL_MS * 2 - 300);
  });

  it("runs installs that share a package manager one after the other", async () => {
    const npm = fakeInstaller("fake-npm");

    await installServices(dir, localApp, [
      { dir: serviceDir("web"), install: `${npm} install`, run: "" },
      { dir: serviceDir("admin"), install: `${npm} install`, run: "" },
    ]);

    // One npm run could write the workspace root the other one is writing.
    expect(lines().map((line) => line.split(" ").slice(0, 2).join(" "))).toEqual([
      "start fake-npm",
      "end fake-npm",
      "start fake-npm",
      "end fake-npm",
    ]);
  });

  it("says which service is installing and which finished while the installs run", async () => {
    const npm = fakeInstaller("fake-npm");
    const pip = fakeInstaller("fake-pip");

    await installServices(
      dir,
      localApp,
      [
        { dir: serviceDir("web"), install: `${npm} install`, run: "" },
        { dir: serviceDir("api"), install: `${pip} install -e .`, run: "" },
      ],
      { progressIntervalMs: 400 },
    );

    const text = output.join("");
    expect(text).toContain("Installing web");
    expect(text).toContain("Installing api");
    // The status line repeats while both are still running, so a long install is not a silent terminal.
    expect(text).toMatch(/still installing api, web \(\d+s\)/);
    expect(text).toMatch(/web.*done/);
    expect(text).toMatch(/api.*done/);
  });

  it("names the service whose install failed, after the other install finished", async () => {
    const npm = fakeInstaller("fake-npm");
    const pip = fakeInstaller("fake-pip", 4);

    const install = installServices(dir, localApp, [
      { dir: serviceDir("web"), install: `${npm} install`, run: "" },
      { dir: serviceDir("api"), install: `${pip} install -e .`, run: "" },
    ]);

    await expect(install).rejects.toThrowError(FliskError);
    await expect(install).rejects.toThrowError(/did not finish in api/);
    // The failure output of the broken install is shown; the healthy one still ran to its end.
    expect(output.join("\n")).toContain("fake-pip broke");
    expect(lines()).toContain("end fake-npm");
  });
});
