// Copyright (c) 2026 Flisk Landscape contributors
// SPDX-License-Identifier: MIT
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runCompletionCommand } from "../../test-support/index.js";

const HAS_BASH = spawnSync("bash", ["--version"], { stdio: "ignore" }).status === 0;

async function renderCompletion(shell: string): Promise<string> {
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  try {
    await runCompletionCommand(["--shell", shell]);
    return log.mock.calls.map(([value]) => String(value)).join("\n");
  } finally {
    log.mockRestore();
  }
}

/**
 * Runs one Tab of the bash script with `flisk` replaced by a shell function that records each call,
 * and returns the offered words and the `flisk` calls the Tab made (#892).
 */
function bashTab(
  script: string,
  words: string[],
  callLog: string,
): { offered: string[]; calls: string[] } {
  writeFileSync(callLog, "");
  const quotedWords = words.map((word) => JSON.stringify(word)).join(" ");
  const probe = `${script}
flisk() {
    printf '%s\\n' "$*" >> ${JSON.stringify(callLog)}
    case "$1" in
        stacks) printf '{"data":{"stacks":[{"name":"core"}]}}' ;;
        resources) printf '{"data":{"resources":[{"name":"orders-api"}]}}' ;;
    esac
}
COMP_WORDS=(${quotedWords})
COMP_CWORD=${words.length - 1}
_flisk_completions
printf '%s\\n' "\${COMPREPLY[*]}"
`;
  const result = spawnSync("bash", ["-s"], { input: probe, encoding: "utf-8" });
  if (result.status !== 0 || result.error) {
    throw result.error ?? new Error(result.stderr);
  }
  return {
    offered: result.stdout.trim().split(/\s+/).filter(Boolean),
    calls: readFileSync(callLog, "utf-8").split("\n").filter(Boolean),
  };
}

describe.skipIf(!HAS_BASH)("bash completion project lookups (#892)", () => {
  let dir: string;
  let callLog: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "flisk-completion-"));
    callLog = join(dir, "calls.log");
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("starts no flisk process for a Tab that needs no project value", async () => {
    const script = await renderCompletion("bash");

    for (const words of [
      ["flisk", ""],
      ["flisk", "up", "--"],
      ["flisk", "doctor", "--"],
      ["flisk", "config", ""],
      ["flisk", "resource", "--type", ""],
      ["flisk", "down", ""],
    ]) {
      expect(bashTab(script, words, callLog).calls, words.join(" ")).toEqual([]);
    }
  });

  it("lists only the stacks for --stack", async () => {
    const { offered, calls } = bashTab(
      await renderCompletion("bash"),
      ["flisk", "up", "--stack", ""],
      callLog,
    );

    expect(offered).toEqual(["core"]);
    expect(calls).toEqual(["stacks --json"]);
  });

  it("lists only the resources for a resource positional and for --only", async () => {
    const script = await renderCompletion("bash");

    const logs = bashTab(script, ["flisk", "logs", ""], callLog);
    expect(logs.offered).toEqual(["orders-api"]);
    expect(logs.calls).toEqual(["resources --json"]);

    const only = bashTab(script, ["flisk", "up", "--only", ""], callLog);
    expect(only.offered).toEqual(["orders-api"]);
    expect(only.calls).toEqual(["resources --json"]);
  });

  it("starts the two lookups of flisk up at the same time", async () => {
    // Each fake lookup waits for the other one to start, so a sequential script would never finish.
    const script = (await renderCompletion("bash")).replace(
      "_flisk_completions() {",
      `_flisk_wait_for() { local i; for i in $(seq 1 50); do grep -q "$1" "$CALL_LOG" && return 0; sleep 0.1; done; return 1; }
_flisk_stacks() { printf 'stacks\\n' >> "$CALL_LOG"; _flisk_wait_for resources && printf 'core\\n'; }
_flisk_resources() { printf 'resources\\n' >> "$CALL_LOG"; _flisk_wait_for stacks && printf 'orders-api\\n'; }
_flisk_completions() {`,
    );
    writeFileSync(callLog, "");
    const probe = `${script}
CALL_LOG=${JSON.stringify(callLog)}
COMP_WORDS=(flisk up "")
COMP_CWORD=2
_flisk_completions
printf '%s\\n' "\${COMPREPLY[*]}"
`;
    const result = spawnSync("bash", ["-s"], { input: probe, encoding: "utf-8", timeout: 20_000 });

    expect(result.stdout.trim().split(/\s+/).sort()).toEqual(["core", "orders-api"]);
  });

  it("lists the stacks and the resources once each for flisk up", async () => {
    const { offered, calls } = bashTab(
      await renderCompletion("bash"),
      ["flisk", "up", ""],
      callLog,
    );

    expect(offered.sort()).toEqual(["core", "orders-api"]);
    expect(calls.sort()).toEqual(["resources --json", "stacks --json"]);
  });
});

describe("powershell completion project lookups (#892)", () => {
  it("fetches the stacks and the resources only where each is offered", async () => {
    const script = await renderCompletion("powershell");

    // The old script fetched both lists whenever either was needed.
    expect(script).not.toMatch(
      /-or \$positional\.Contains\(\$commandPath\)\) \{\s*try \{ \$stacks = .*\s*try \{ \$resources = /,
    );
    expect(script).toContain("$needsStacks");
    expect(script).toContain("$needsResources");
  });
});
