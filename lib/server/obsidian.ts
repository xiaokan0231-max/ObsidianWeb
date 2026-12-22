import { isOperationalPath } from "@/lib/vault-boundary.mjs";
import { createVaultCache } from "./vault-cache.ts";
import { createPublishedVaultReader } from "./published-vault.ts";
import { invalidateReadModel } from "./codex-bridge.ts";
import type { VaultScope } from "../vault-scope.ts";
import { fetchSealedPublishedAsset, publishedAssetSecrets } from "./sealed-assets.ts";

async function loadPublishedAsset(file: string) {
  // 发布副本由部署资源提供；不回连本机，也不把个人笔记打进 JavaScript 源码。
  const { env } = await import("cloudflare:workers");
  const assets = env.ASSETS;
  if (!assets) throw new Error("云端发布资源未配置");
  const secrets = publishedAssetSecrets(env as { SITE_ASSET_SECRET?: string; SITE_ASSET_SECRET_NEXT?: string });
  const response = await fetchSealedPublishedAsset(assets, new Request(`http://localhost/_published-vault/${file}`), secrets);
  if (!response.ok) throw new Error("云端内容尚未发布，请重新发布代码和笔记");
  return response.json();
}
const publishedVault = createPublishedVaultReader(
  () => loadPublishedAsset("manifest.json"),
  async (file) => await loadPublishedAsset(file) as ObsidianNote[],
);

export function usesPublishedVault() {
  return process.env.OBSIDIAN_DATA_SOURCE === "published";
}

export type ObsidianNote = {
  path: string;
  stat: {
    ctime: number;
    mtime: number;
    size: number;
  };
  tags: string[];
  frontmatter: Record<string, unknown>;
  content: string;
};

type VaultListing = { files?: string[] };

const OBSIDIAN_URL = (
  process.env.OBSIDIAN_API_URL ?? "http://127.0.0.1:27123"
).replace(/\/$/, "");

function headers(accept = "application/json", contentType?: string) {
  const apiKey = process.env.OBSIDIAN_API_KEY;
  if (!apiKey) throw new Error("OBSIDIAN_API_KEY is not configured");
  return {
    Accept: accept,
    Authorization: `Bearer ${apiKey}`,
    ...(contentType ? { "Content-Type": contentType } : {}),
  };
}

async function request(path: string, init: RequestInit = {}) {
  const response = await fetch(`${OBSIDIAN_URL}${path}`, {
    ...init,
    cache: "no-store",
    // Obsidian 卡住时没有超时就是无限等待：页面停在「正在读取」，什么提示都不给。
    signal: init.signal ?? AbortSignal.timeout(15_000),
    headers: {
      ...headers(),
      ...(init.headers ?? {}),
    },
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(
      `Obsidian returned ${response.status} for ${path}${detail ? `: ${detail.slice(0, 240)}` : ""}`,
    );
  }
  return response;
}

async function requestJson<T>(path: string, accept?: string): Promise<T> {
  const response = await request(path, {
    headers: headers(accept),
  });
  return (await response.json()) as T;
}

export async function listMarkdownFiles(prefix = ""): Promise<string[]> {
  if (usesPublishedVault()) return publishedVault.listPaths(prefix);
  const endpoint = prefix ? `/vault/${encodeURIComponent(prefix)}` : "/vault/";
  const listing = await requestJson<VaultListing>(endpoint);
  const notes: string[] = [];
  for (const entry of listing.files ?? []) {
    const fullPath = `${prefix}${entry}`;
    if (!isOperationalPath(fullPath)) continue;
    if (entry.endsWith("/")) {
      notes.push(...(await listMarkdownFiles(fullPath)));
    } else if (entry.toLowerCase().endsWith(".md")) {
      notes.push(fullPath);
    }
  }
  return notes;
}

async function mapConcurrent<T, R>(
  values: T[],
  limit: number,
  mapper: (value: T) => Promise<R>,
) {
  const results = new Array<R>(values.length);
  let cursor = 0;
  async function worker() {
    while (cursor < values.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await mapper(values[index]);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(limit, values.length) }, () => worker()),
  );
  return results;
}

export async function readNote(path: string) {
  if (usesPublishedVault()) return publishedVault.readNote(path);
  return requestJson<ObsidianNote>(
    `/vault/${encodeURIComponent(path)}`,
    "application/vnd.olrapi.note+json",
  );
}

/** 面谈读音是私有 Vault 中的短音频，发布快照不包含附件。 */
export async function readInterviewAudio(clip: string) {
  if (usesPublishedVault() || !/^[a-f0-9]{24}$/.test(clip)) return null;
  const path = `20_求職/_面接音声/${clip}.mp3`;
  const response = await request(`/vault/${encodeURIComponent(path)}`, { headers: headers("audio/mpeg") });
  return response.arrayBuffer();
}

const ILLUSTRATION_TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", gif: "image/gif", webp: "image/webp" };

/**
 * 入职分册和房源的配图，存成私有附件（官网改版、房源下架后原地址就失效）。文件名固定为来源地址的哈希，
 * 目录和扩展名都不由请求决定；不收 svg，它能带脚本。发布快照不包含附件。
 */
async function readPrivateImage(folder: string, name: string) {
  const extension = name.match(/^[a-f0-9]{24}\.(png|jpg|gif|webp)$/)?.[1];
  if (usesPublishedVault() || !extension) return null;
  const type = ILLUSTRATION_TYPES[extension];
  const response = await request(`/vault/${encodeURIComponent(`${folder}/${name}`)}`, { headers: headers(type) });
  return { bytes: await response.arrayBuffer(), type };
}
export const readIllustration = (name: string) => readPrivateImage("20_求職/_入职图", name);
export const readRentalPhoto = (name: string) => readPrivateImage("80_AI分析/_找房图", name);

/** 「进屋走走」每套房源一个文件夹：房间数据和卡片上的俯视小图。和照片一样只在本机提供。 */
async function readSpaceFile(rank: string, file: string, type: string) {
  if (usesPublishedVault() || !/^[1-9]\d{0,4}$/.test(rank)) return null;
  const response = await request(`/vault/${encodeURIComponent(`80_AI分析/_找房3D/${rank}/${file}`)}`, { headers: headers(type) });
  return { bytes: await response.arrayBuffer(), type };
}
export const readRentalSpace = (rank: string) => readSpaceFile(rank, "model.json", "application/json");
export const readRentalDoll = (rank: string) => readSpaceFile(rank, "doll.webp", "image/webp");

/**
 * 全库 mtime 一次拿齐（POST /search/ + JsonLogic，实测 320 文件 12ms）。
 * 这是缓存层的变更信号；插件不支持该端点时返回 null，缓存层自己退回全量爬取。
 */
async function statAllNotes(): Promise<Map<string, number> | null> {
  try {
    const response = await request("/search/", {
      method: "POST",
      headers: headers("application/json", "application/vnd.olrapi.jsonlogic+json"),
      body: JSON.stringify({ var: "stat.mtime" }),
    });
    const rows = (await response.json()) as { filename?: string; result?: unknown }[];
    const stats = new Map<string, number>();
    for (const row of rows) {
      if (!row.filename?.toLowerCase().endsWith(".md")) continue;
      if (!isOperationalPath(row.filename)) continue;
      if (typeof row.result !== "number") continue;
      stats.set(row.filename, row.result);
    }
    return stats.size > 0 ? stats : null;
  } catch {
    return null;
  }
}

const vaultCache = createVaultCache({
  statAllNotes,
  readNote,
  crawlAllNotes: async () => {
    const paths = await listMarkdownFiles();
    return mapConcurrent(paths, 8, readNote);
  },
});

/**
 * 读全库。默认走缓存（1 次 mtime 扫描 + 只重取变过的文件）；
 * force 用于「我不信缓存」的场景（页面上的 R 键），行为等于改动前的全量爬取。
 */
export async function readAllNotes(options?: { force?: boolean; scope?: VaultScope | readonly VaultScope[] }) {
  if (usesPublishedVault()) return publishedVault.readAll(options?.scope);
  return vaultCache.readAll(options);
}

// 「笔记还没建」和「Obsidian 挂了」只能靠 request() 抛出的文案区分。
// 判定收在这里：散在各 route 时它有 9 份，改一处就等于漏改八处。
export function isMissingNoteError(error: unknown) {
  return error instanceof Error && error.message.includes("returned 404");
}

// 可选读取的唯一入口：只把 404 折成 null，认证失效・连不上・500 一律照原样抛出。
// 判断放在这里而不是各个调用点，是因为「只吞 404」被抄到第五份时，
// 迟早有一份会把别的失败也吞掉——而那种失败在页面上跟「笔记还没建」长得一模一样。
export async function readNoteOrNull(path: string) {
  try {
    return await readNote(path);
  } catch (error) {
    if (isMissingNoteError(error)) return null;
    throw error;
  }
}

// 存在与否就是「读不读得到」，往返也一样是一次，所以判定不留第二份。
export async function noteExists(path: string) {
  return (await readNoteOrNull(path)) !== null;
}

export async function writeNote(path: string, content: string) {
  if (usesPublishedVault()) throw new Error("线上版本只供查看；请在本机更新后重新发布");
  await request(`/vault/${encodeURIComponent(path)}`, {
    method: "PUT",
    headers: headers("application/json", "text/markdown; charset=utf-8"),
    body: content,
  });
  // 写穿失效：同一请求内紧随的 readAllNotes（语言路由的收尾都这么干）要能看到新内容。
  vaultCache.invalidate(path);
  await invalidateReadModel([path]);
}

export async function appendNote(path: string, content: string) {
  if (usesPublishedVault()) throw new Error("线上版本只供查看；请在本机更新后重新发布");
  if (!(await noteExists(path))) {
    await writeNote(path, content.replace(/^\n+/, ""));
    return;
  }
  await request(`/vault/${encodeURIComponent(path)}`, {
    method: "POST",
    headers: headers("application/json", "text/markdown; charset=utf-8"),
    body: content,
  });
  vaultCache.invalidate(path);
  await invalidateReadModel([path]);
}

export async function patchHeading(
  path: string,
  heading: string,
  content: string,
) {
  if (usesPublishedVault()) throw new Error("线上版本只供查看；请在本机更新后重新发布");
  await request(`/vault/${encodeURIComponent(path)}`, {
    method: "PATCH",
    headers: {
      ...headers("application/json", "text/markdown; charset=utf-8"),
      Operation: "replace",
      "Target-Type": "heading",
      Target: heading,
      "Create-Target-If-Missing": "true",
    },
    body: content,
  });
  vaultCache.invalidate(path);
  await invalidateReadModel([path]);
}

export async function uniquePath(path: string) {
  if (!(await noteExists(path))) return path;
  const extension = path.toLowerCase().endsWith(".md") ? ".md" : "";
  const base = extension ? path.slice(0, -3) : path;
  for (let index = 2; index < 1000; index += 1) {
    const candidate = `${base}_${index}${extension}`;
    if (!(await noteExists(candidate))) return candidate;
  }
  throw new Error(`Could not find a unique Vault path for ${path}`);
}
