import { instagramLink, type InstagramPost } from "./instagram";
import { Buffer } from "node:buffer";
function decode(value: string) {
  const codes: Record<string, string> = {
    amp: "&",
    quot: '"',
    apos: "'",
    lt: "<",
    gt: ">",
    nbsp: " ",
  };
  return value.replace(
    /&(amp|quot|apos|lt|gt|nbsp|#x[\da-f]+|#\d+);/gi,
    (entity, key: string) => {
      if (!key.startsWith("#")) return codes[key.toLowerCase()] || entity;
      const n = Number(key.slice(1).replace(/^x/i, "0x"));
      return n <= 0x10ffff ? String.fromCodePoint(n) : entity;
    },
  );
}
export function readPost(html: string) {
  const props = new Map<string, string>();
  for (const tag of html.match(/<meta\s[^>]{1,24000}>/gi) || []) {
    const name = tag.match(/\b(?:property|name)\s*=\s*["']([^"']+)["']/i)?.[1];
    const content = tag.match(/\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    if (name && content)
      props.set(name, decode(content[1] ?? content[2]).trim());
  }
  const image = props.get("og:image") || "";
  const descriptions = [
    props.get("og:description"),
    props.get("description"),
    props.get("og:title"),
  ];
  const value = descriptions.find((s) => s && /[:：]\s*["“]/.test(s));
  let caption =
    value
      ?.replace(/^[^\n]{0,400}?[:：]\s*["“]/, "")
      .replace(/["”]\.?\s*$/, "")
      .trim() || "";
  if (!caption && image && /on Instagram/i.test(props.get("og:title") || ""))
    caption = props.get("og:description") || "";
  if (
    !caption ||
    /^(?:log in|sign up|join instagram|see photos|welcome to instagram)/i.test(
      caption,
    )
  )
    return;
  return { caption: caption.slice(0, 8000), image };
}
async function body(res: Response, limit: number) {
  const reader = res.body?.getReader();
  if (!reader) throw Error();
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > limit) {
      await reader.cancel();
      throw Error();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}
async function cover(image: string) {
  const u = new URL(image);
  if (
    u.protocol !== "https:" ||
    u.username ||
    u.password ||
    u.port ||
    !/^scontent[\w.-]*\.(?:cdninstagram\.com|fbcdn\.net)$/i.test(u.hostname)
  )
    return "";
  const res = await fetch(u.href, {
    redirect: "manual",
    headers: { "User-Agent": "Savor/1.0" },
    signal: AbortSignal.timeout(4000),
  });
  const type = res.headers.get("content-type")?.split(";")[0] || "";
  if (!res.ok || !/^image\/(jpeg|png|webp|avif)$/.test(type)) return "";
  return (
    "data:" + type + ";base64," + (await body(res, 2200000)).toString("base64")
  );
}
export async function publicPost(
  link: string,
): Promise<InstagramPost | undefined> {
  let source = instagramLink(link);
  const signal = AbortSignal.timeout(7500);
  // Never forward a cookie or follow a redirect outside the permalink allowlist.
  for (let i = 0; source && i < 4; i++) {
    const res = await fetch(source, {
      redirect: "manual",
      signal,
      headers: {
        "User-Agent": "Savor/1.0",
        Accept: "text/html",
        "Accept-Language": "en-US,en;q=0.8",
      },
    });
    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel();
      const location = new URL(res.headers.get("location") || source, source);
      const next = instagramLink(location.href);
      if (!next || next === source) return;
      source = next;
      continue;
    }
    if (!res.ok || !res.headers.get("content-type")?.includes("text/html"))
      return;
    const post = readPost((await body(res, 3000000)).toString("utf8"));
    if (!post) return;
    const photo = post.image ? await cover(post.image).catch(() => "") : "";
    return { source, caption: post.caption, photo };
  }
}
