import type { NextApiRequest, NextApiResponse } from "next";
import { publicPost } from "../../savor-server/instagram-server";
import { instagramLink } from "../../savor-server/instagram";

export const config = { api: { bodyParser: { sizeLimit: "10kb" } } };
export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).end();
  }
  if (
    req.headers["x-savor"] !== "1" ||
    !req.headers["content-type"]?.startsWith("application/json") ||
    (req.headers["sec-fetch-site"] &&
      req.headers["sec-fetch-site"] !== "same-origin")
  )
    return res.status(403).end();
  const link = typeof req.body?.url === "string" && instagramLink(req.body.url);
  if (!link) return res.status(400).json(null);
  const post = await publicPost(link).catch(() => null);
  return res.status(post ? 200 : 422).json(post || null);
}
