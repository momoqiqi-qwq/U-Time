import { statSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const appRoot = fileURLToPath(new URL("../", import.meta.url));
const buckets = [
  ["界面源码", "src"], ["公共资源", "public"], ["测试与构建脚本", "scripts"],
  ["原生源码", "src-tauri/src"], ["Android 镜像源码", "android"],
  ["依赖（可再安装）", "node_modules"], ["前端构建产物", "dist"],
  ["Rust 构建缓存", "src-tauri/target"], ["Windows 独立编译缓存", "src-tauri/target-care-windows"],
  ["Android 生成目录（含缓存）", "src-tauri/gen"], ["原生依赖编译目录", "src-tauri/native"],
];

function measure(path) {
  let bytes = 0, files = 0;
  function visit(directory) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const file = join(directory, entry.name);
      if (entry.isDirectory()) visit(file);
      else if (entry.isFile()) { bytes += statSync(file).size; files++; }
      // Don't follow symlinks, junctions or other non-regular entries.
    }
  }
  visit(path);
  return { bytes, files };
}
const report = buckets.map(([kind, path]) => {
  const location = join(appRoot, path);
  try { return { kind, path, ...measure(location) }; }
  catch (error) {
    if (error.code === "ENOENT") return { kind, path, bytes: 0, files: 0, missing: true };
    throw error;
  }
});
if (process.argv.includes("--json")) console.log(JSON.stringify(report, null, 2));
else {
  console.table(report.map(({ kind, path, bytes, files, missing }) => ({
    分类: kind, 目录: path, MiB: (bytes / 1024 ** 2).toFixed(2), 文件数: files, 状态: missing ? "不存在" : "",
  })));
  console.log("只读统计：未删除、移动或修改任何文件；未读取应用用户数据。");
}
