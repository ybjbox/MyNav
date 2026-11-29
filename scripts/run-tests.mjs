/* 跨平台单元测试运行器：用 esbuild 编译 scripts/*.test.ts 为 ESM 后交由 node --test 执行 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const esbuild = require("esbuild");

const scriptsDir = path.dirname(fileURLToPath(import.meta.url));
const testFiles = fs
  .readdirSync(scriptsDir)
  .filter((name) => name.endsWith(".test.ts"))
  .sort();

if (testFiles.length === 0) {
  console.log("No *.test.ts files found in scripts/");
  process.exit(0);
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mynav-tests-"));
let exitCode = 1;

try {
  const compiled = testFiles.map((file) => {
    const outFile = path.join(tmpDir, file.replace(/\.ts$/, ".mjs"));
    esbuild.buildSync({
      entryPoints: [path.join(scriptsDir, file)],
      bundle: true,
      platform: "node",
      format: "esm",
      outfile: outFile,
    });
    return outFile;
  });

  const res = spawnSync(process.execPath, ["--test", ...compiled], {
    stdio: "inherit",
  });
  exitCode = res.status ?? 1;
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

process.exit(exitCode);
