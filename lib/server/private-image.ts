type PrivateFile = { bytes: ArrayBuffer; type: string };

/** 私有附件只给本机页面看：与读音接口一样按主机名拦，非本机一律当作不存在。 */
export async function privateImageResponse(request: Request, read: (name: string) => Promise<PrivateFile | null>, key = "image") {
  const url = new URL(request.url);
  const headers = { "Cross-Origin-Resource-Policy": "same-origin", "X-Content-Type-Options": "nosniff" };
  const missing = () => new Response(null, { status: 404, headers: { ...headers, "Cache-Control": "no-store" } });
  if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) return missing();
  const image = await read(url.searchParams.get(key) ?? "").catch(() => null);
  if (!image) return missing();
  // 文件名是来源地址的哈希，同一地址换了图名字不变，所以每次都重新确认。
  return new Response(image.bytes, { headers: { ...headers, "Content-Type": image.type, "Cache-Control": "private, no-cache" } });
}
