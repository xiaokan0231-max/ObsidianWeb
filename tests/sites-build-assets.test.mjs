import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { sites } from "../build/sites-vite-plugin.ts";

test("本机明文快照不进入部署静态目录，清掉已退休资源并保留其他页面资产", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "sites-build-assets-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await Promise.all(["public/_published-vault", "public/_published-vault.tmp", "public/_published-vault.previous", "public/icons", "dist/client/_published-vault", ".openai", "drizzle"].map((path) => mkdir(join(root, path), { recursive: true })));
  await writeFile(join(root, "public/_published-vault/manifest.json"), '{"readModel":"current"}');
  await writeFile(join(root, "public/_published-vault/current.json.gz"), "compressed");
  await writeFile(join(root, "dist/client/_published-vault/retired.json"), "retired");
  await writeFile(join(root, "dist/client/keep.svg"), "keep");
  await writeFile(join(root, ".openai/hosting.json"), '{"d1":"DB"}');
  await writeFile(join(root, "drizzle/0000.sql"), "SELECT 1;");
  await writeFile(join(root, "public/icons/sample.svg"), "icon");
  const plugin = sites();
  assert.equal(plugin.config().environments.client.build.copyPublicDir, false);
  plugin.configResolved({ root });
  const client = { environment: { name: "client", config: {
    publicDir: join(root, "public"), build: { outDir: "dist/client", write: true },
  } } };
  await plugin.generateBundle.call(client);
  assert.equal(await readFile(join(root, "dist/client/icons/sample.svg"), "utf8"), "icon");
  for (const path of ["_published-vault/manifest.json", "_published-vault.tmp", "_published-vault.previous"]) {
    await assert.rejects(readFile(join(root, "dist/client", path)), { code: "ENOENT" });
  }
  await mkdir(join(root, "dist/client/_published-vault.previous"));
  await plugin.writeBundle.call({ environment: { name: "ssr", config: { build: { outDir: "dist/server" } } } });
  assert.equal(await readFile(join(root, "dist/client/_published-vault/retired.json"), "utf8"), "retired");
  await assert.rejects(readdir(join(root, "dist/.openai")), { code: "ENOENT" });
  await plugin.writeBundle.call(client);
  await assert.rejects(readdir(join(root, "dist/client/_published-vault.previous")), { code: "ENOENT" });
  await assert.rejects(readdir(join(root, "dist/client/_published-vault")), { code: "ENOENT" });
  assert.equal(await readFile(join(root, "dist/client/keep.svg"), "utf8"), "keep");
  assert.equal(await readFile(join(root, "dist/.openai/drizzle/0000.sql"), "utf8"), "SELECT 1;");
  await plugin.writeBundle.call(client);
  await assert.rejects(readdir(join(root, "dist/client/_published-vault")), { code: "ENOENT" });
});
