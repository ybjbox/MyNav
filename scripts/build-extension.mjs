/* 零额外依赖构建全量离线 MV3 浏览器扩展目录（dist-ext/）与可上架 ZIP（dist-ext-zip/mynav-mv3.zip） */
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const outDir = path.join(rootDir, "dist-ext");
const zipDir = path.join(rootDir, "dist-ext-zip");
const zipFile = path.join(zipDir, "mynav-mv3.zip");

const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, "package.json"), "utf8"));
const rawVersion = String(pkg.version || "1.0.0").split("-")[0];
const versionParts = rawVersion
  .split(".")
  .map((part) => Math.max(0, Math.min(65535, parseInt(part, 10) || 0)))
  .slice(0, 4);
const version = (versionParts.length ? versionParts : [1, 0, 0]).join(".");

const rawApiBase = (process.env.VITE_API_BASE || "https://nav.403333.xyz").trim().replace(/\/+$/, "");
const apiOrigin = new URL(rawApiBase).origin;

if (!fs.existsSync(path.join(rootDir, "frontend/node_modules/.bin/vite"))) {
  execSync("npm --prefix frontend ci --no-audit --no-fund", { cwd: rootDir, stdio: "inherit" });
}

execSync("npm --prefix frontend run build", {
  cwd: rootDir,
  stdio: "inherit",
  env: {
    ...process.env,
    BUILD_TARGET: "extension",
    VITE_EXT_BUILD: "1",
    VITE_API_BASE: rawApiBase,
  },
});

for (const webOnly of ["_headers", "sw.js", "manifest.json"]) {
  fs.rmSync(path.join(outDir, webOnly), { force: true });
}

const indexHtmlPath = path.join(outDir, "index.html");
let html = fs.readFileSync(indexHtmlPath, "utf8");
html = html
  .replace(/<link[^>]*rel=["']manifest["'][^>]*>\s*/gi, "")
  .replace(/href=["']\/favicon\.svg["']/gi, 'href="./favicon.svg"')
  .replace(/href=["']\/apple-touch-icon\.png["']/gi, 'href="./apple-touch-icon.png"');
fs.writeFileSync(indexHtmlPath, html, "utf8");

const iconsSrc = path.join(rootDir, "extension", "icons");
const iconsDst = path.join(outDir, "icons");
fs.mkdirSync(iconsDst, { recursive: true });
for (const name of ["icon-16.png", "icon-48.png", "icon-128.png"]) {
  fs.copyFileSync(path.join(iconsSrc, name), path.join(iconsDst, name));
}

const manifest = {
  manifest_version: 3,
  name: "MyNav 新标签页",
  short_name: "MyNav",
  version,
  description: "MyNav 离线极速新标签页，支持云端配置同步与家庭内外网自动识别",
  icons: {
    "16": "icons/icon-16.png",
    "48": "icons/icon-48.png",
    "128": "icons/icon-128.png",
  },
  chrome_url_overrides: {
    newtab: "index.html",
  },
  host_permissions: [
    `${apiOrigin}/*`,
    "https://ipv4.gdt.qq.com/*",
    "https://myip.ipip.net/*",
  ],
  content_security_policy: {
    extension_pages: "script-src 'self'; object-src 'self'",
  },
};
fs.writeFileSync(path.join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n", "utf8");

/* ---------- 纯 Node 标准 ZIP 打包（UTF-8 文件名 + CRC32 + Deflate，正斜杠路径） ---------- */
const crcTable = new Uint32Array(256);
for (let i = 0; i < 256; i += 1) {
  let c = i;
  for (let k = 0; k < 8; k += 1) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  crcTable[i] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function dosDateTime(date) {
  const year = Math.max(1980, date.getFullYear());
  const dosTime =
    ((date.getHours() & 0x1f) << 11) |
    ((date.getMinutes() & 0x3f) << 5) |
    ((date.getSeconds() >> 1) & 0x1f);
  const dosDate =
    (((year - 1980) & 0x7f) << 9) |
    (((date.getMonth() + 1) & 0x0f) << 5) |
    (date.getDate() & 0x1f);
  return { dosTime, dosDate };
}

function collectFiles(dir, prefix = "") {
  const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  const list = [];
  for (const ent of entries) {
    const abs = path.join(dir, ent.name);
    const rel = prefix ? `${prefix}/${ent.name}` : ent.name;
    if (ent.isDirectory()) {
      list.push(...collectFiles(abs, rel));
    } else if (ent.isFile()) {
      list.push({ abs, rel });
    }
  }
  return list;
}

function buildZip(srcDir, targetZip) {
  const files = collectFiles(srcDir);
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const f of files) {
    const raw = fs.readFileSync(f.abs);
    const stat = fs.statSync(f.abs);
    const { dosTime, dosDate } = dosDateTime(stat.mtime);
    const deflated = zlib.deflateRawSync(raw, { level: 9 });
    const useDeflate = deflated.length < raw.length;
    const payload = useDeflate ? deflated : raw;
    const method = useDeflate ? 8 : 0;
    const crc = crc32(raw);
    const nameBuf = Buffer.from(f.rel, "utf8");

    const localHdr = Buffer.alloc(30);
    localHdr.writeUInt32LE(0x04034b50, 0);
    localHdr.writeUInt16LE(20, 4);
    localHdr.writeUInt16LE(0x0800, 6); // UTF-8
    localHdr.writeUInt16LE(method, 8);
    localHdr.writeUInt16LE(dosTime, 10);
    localHdr.writeUInt16LE(dosDate, 12);
    localHdr.writeUInt32LE(crc, 14);
    localHdr.writeUInt32LE(payload.length, 18);
    localHdr.writeUInt32LE(raw.length, 22);
    localHdr.writeUInt16LE(nameBuf.length, 26);
    localHdr.writeUInt16LE(0, 28);

    localParts.push(localHdr, nameBuf, payload);

    const centralHdr = Buffer.alloc(46);
    centralHdr.writeUInt32LE(0x02014b50, 0);
    centralHdr.writeUInt16LE(20, 4);
    centralHdr.writeUInt16LE(20, 6);
    centralHdr.writeUInt16LE(0x0800, 8);
    centralHdr.writeUInt16LE(method, 10);
    centralHdr.writeUInt16LE(dosTime, 12);
    centralHdr.writeUInt16LE(dosDate, 14);
    centralHdr.writeUInt32LE(crc, 16);
    centralHdr.writeUInt32LE(payload.length, 20);
    centralHdr.writeUInt32LE(raw.length, 24);
    centralHdr.writeUInt16LE(nameBuf.length, 28);
    centralHdr.writeUInt16LE(0, 30);
    centralHdr.writeUInt16LE(0, 32);
    centralHdr.writeUInt16LE(0, 34);
    centralHdr.writeUInt16LE(0, 36);
    centralHdr.writeUInt32LE(0, 38);
    centralHdr.writeUInt32LE(offset, 42);

    centralParts.push(centralHdr, nameBuf);
    offset += localHdr.length + nameBuf.length + payload.length;
  }

  const centralSize = centralParts.reduce((sum, b) => sum + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  fs.mkdirSync(path.dirname(targetZip), { recursive: true });
  fs.writeFileSync(targetZip, Buffer.concat([...localParts, ...centralParts, eocd]));
  return files.length;
}

const packedCount = buildZip(outDir, zipFile);
const zipSizeKb = (fs.statSync(zipFile).size / 1024).toFixed(1);
console.log(`\nMV3 扩展构建完成（API Base: ${apiOrigin}）：`);
console.log(`- 解压目录（Chrome 本地加载）: ${outDir}`);
console.log(`- 商店压缩包（${packedCount} 个文件，${zipSizeKb} KB）: ${zipFile}`);
