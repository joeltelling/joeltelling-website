// Only public post and Reel permalinks. Discard tracking and account parameters.
export function instagramLink(raw: string) {
  if (!raw || raw.length > 8192) return "";
  const part = raw.match(
    /(?:https?:\/\/|\b)(?:(?:www|m)\.)?instagram\.com\/[^\s<>"']+/i,
  );
  if (!part || (part.index && /[\w@./-]/.test(raw[part.index - 1]))) return "";
  try {
    const url = new URL(
      /^https?:/i.test(part[0]) ? part[0] : "https://" + part[0],
    );
    const match = url.pathname.match(
      /^\/(?:(?:[a-z0-9_.]{1,30})\/)?(reels?|p|tv)\/([\w-]{4,80})\/?[.,!)]?$/i,
    );
    if (!match) return "";
    const prefix = url.pathname.startsWith("/share/") ? "share/" : "";
    return (
      "https://www.instagram.com/" +
      prefix +
      (match[1] === "reels" ? "reel" : match[1]) +
      "/" +
      match[2] +
      "/"
    );
  } catch {
    return "";
  }
}
export function sharedInstagram(hash: string) {
  if (!hash.startsWith("#instagram=")) return "";
  const input = hash.slice("#instagram=".length);
  try {
    return instagramLink(decodeURIComponent(input));
  } catch {
    return instagramLink(input);
  }
}
export type InstagramPost = { source: string; caption: string; photo: string };
