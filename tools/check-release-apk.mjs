// 从实际 APK 读取清单、ABI 和签名，防止旧产物被按新版本重命名后进入发布目录。
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";

const [version, apk] = process.argv.slice(2);
assert.match(version, /^\d+\.\d+\.\d+$/);
const [major, minor, patch] = version.split(".").map(Number);
const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || "D:/Environment/android-sdk";
const root = join(sdk, "build-tools");
const tools = readdirSync(root).filter(v => /^\d+\.\d+\.\d+$/.test(v))
  .sort((a, b) => b.localeCompare(a, "en", { numeric: true }))
  .map(v => join(root, v)).find(dir =>
    existsSync(join(dir, "aapt.exe")) && existsSync(join(dir, "lib", "apksigner.jar")));
assert.ok(tools, "找不到 Android build-tools 的 aapt 和 apksigner");
const run = (command, args) => execFileSync(command, args, { encoding: "utf8", windowsHide: true });
const manifest = run(join(tools, "aapt.exe"), ["dump", "badging", apk]);
const pkg = manifest.match(/^package: .+$/m)?.[0] || "";
assert.equal(pkg.match(/\bname='([^']+)'/)?.[1], "com.yile.letime", "包名不符");
assert.equal(pkg.match(/versionName='([^']+)'/)?.[1], version, "APK 版本不符");
assert.equal(Number(pkg.match(/versionCode='(\d+)'/)?.[1]), major * 10000 + minor * 100 + patch, "版本码不符");
const abis = [...(manifest.match(/^native-code: .+$/m)?.[0] || "").matchAll(/'([^']+)'/g)].map(m => m[1]);
assert.deepEqual(abis.sort(), ["arm64-v8a", "x86_64"], "APK 必须包含两种发布架构");
const java = process.env.JAVA_HOME ? join(process.env.JAVA_HOME, "bin", "java.exe") : "java";
const certs = run(java, ["-jar", join(tools, "lib", "apksigner.jar"), "verify", "--print-certs", apk]);
// v0.313.0 公开安装包的签名证书指纹，保证已安装用户可以直接覆盖升级。
const signers = [...certs.matchAll(/^Signer #\d+ certificate SHA-256 digest: ([a-f\d]+)/gmi)];
assert.deepEqual(signers.map(m => m[1].toLowerCase()),
  ["bea7abd2f49852a4910827f98e5a281201c01cad41e3229c1ec4cd6cc32e3f20"], "APK 发布证书不符");
console.log(`✓ APK v${version} 包名、版本码、${abis.join(" + ")} 和发布签名一致`);
