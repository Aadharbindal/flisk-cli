// Copyright (c) 2026 Flisk Landscape contributors
// SPDX-License-Identifier: MIT
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { resolveRunTarget } from "../../commands/run.js";
import { createTempDir } from "../../test-support/index.js";
import { EnvFileError, readEnvFileValues } from "../env-selection.js";
import { parseEnv, parseEnvWithProblems } from "../env-validator.js";
import { runVariables } from "../native-up.js";

const PEM = "-----BEGIN KEY-----\nAAAA\n-----END KEY-----";

// One row per case the issue lists (#998): each .env text and the values a child process must receive.
const cases: Array<{ name: string; env: string; expected: Record<string, string> }> = [
  {
    name: "multiline double-quoted value",
    env: `PRIVATE_KEY="${PEM}"\nAFTER=ok\n`,
    expected: { PRIVATE_KEY: PEM, AFTER: "ok" },
  },
  {
    name: "multiline single-quoted value",
    env: `PRIVATE_KEY='${PEM}'\nAFTER=ok\n`,
    expected: { PRIVATE_KEY: PEM, AFTER: "ok" },
  },
  {
    name: "multiline value with CRLF line endings",
    env: `PRIVATE_KEY="${PEM}"\r\nAFTER=ok\r\n`.replace(/\n/g, "\r\n").replace(/\r\r/g, "\r"),
    expected: { PRIVATE_KEY: PEM, AFTER: "ok" },
  },
  {
    name: "pretty-printed JSON across lines",
    env: `SA_JSON='{\n  "type": "service_account",\n  "id": 1\n}'\n`,
    expected: { SA_JSON: '{\n  "type": "service_account",\n  "id": 1\n}' },
  },
  {
    name: "escaped quote inside a multiline double-quoted value",
    env: `MSG="line \\"one\\"\nline two"\n`,
    expected: { MSG: 'line "one"\nline two' },
  },
  {
    name: "comment after a closing quote that spans lines",
    env: `PRIVATE_KEY="${PEM}" # the key\n`,
    expected: { PRIVATE_KEY: PEM },
  },
  {
    name: "# inside quotes and after unquoted values",
    env: `A="has # hash"\nB=plain # comment\n`,
    expected: { A: "has # hash", B: "plain" },
  },
  {
    name: "export prefix",
    env: `export TOKEN=abc\nexport KEY="${PEM}"\n`,
    expected: { TOKEN: "abc", KEY: PEM },
  },
  {
    name: "= inside values",
    env: `DSN=postgres://u:p@h/db?a=1&b=2\nQ="x=y=z"\n`,
    expected: { DSN: "postgres://u:p@h/db?a=1&b=2", Q: "x=y=z" },
  },
  {
    name: "$ in values",
    env: `PRICE=$5\nRAW='$HOME stays'\nDQ="\\$HOME"\n`,
    expected: { PRICE: "$5", RAW: "$HOME stays", DQ: "$HOME" },
  },
  {
    name: "single-line values keep their meaning",
    env: `A=1\nB="two"\nC='three'\n`,
    expected: { A: "1", B: "two", C: "three" },
  },
];

describe("multiline .env values (#998)", () => {
  it.each(cases)("parses $name", ({ env, expected }) => {
    expect(Object.fromEntries(parseEnv(env))).toEqual(expected);
  });

  it("reports an unterminated quote with its line instead of truncating silently", () => {
    const { values, problems } = parseEnvWithProblems(`A=1\nKEY="-----BEGIN KEY-----\nAAAA\n`);
    expect(problems).toEqual([{ line: 2, name: "KEY", quote: '"' }]);
    expect(values.get("A")).toBe("1");
  });

  it("names the env file and line of an unterminated quote", () => {
    const dir = createTempDir();
    const path = join(dir, ".env");
    writeFileSync(path, `A=1\nKEY='open\nnever closed\n`);
    expect(() => readEnvFileValues(path)).toThrow(EnvFileError);
    expect(() => readEnvFileValues(path)).toThrow(`${path}:2`);
  });

  it("gives flisk run and flisk up the same multiline value", () => {
    const root = createTempDir();
    mkdirSync(join(root, ".flisk"), { recursive: true });
    writeFileSync(
      join(root, ".flisk", "project.json"),
      JSON.stringify({ project: { name: "Env-Test" } }),
    );
    writeFileSync(join(root, ".env"), `PRIVATE_KEY="${PEM}"\n`);
    const dir = join(root, "services", "app", "api");
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "service.json"),
      JSON.stringify({
        schemaVersion: 1,
        appName: "api",
        appType: "backend",
        stack: "app",
        command: "node server.js",
        port: 4567,
      }),
    );

    const viaRun = resolveRunTarget(root, "api", ["node", "envdump.js"]).env?.PRIVATE_KEY;
    const viaUp = runVariables(root, undefined, { persistCheckout: false }).PRIVATE_KEY;

    expect(viaRun).toBe(PEM);
    expect(viaUp).toBe(PEM);
  });
});
