// pages/api/dartscore.ts on joeltelling.com. Keep web sessions in first-party
// HttpOnly cookies. Only the installed app uses an explicit session token.
import type { NextApiRequest, NextApiResponse } from 'next'
const auth = 'https://ep-fragrant-silence-bfptoaz5.neonauth.c-5.us-west-2.aws.neon.tech/neondb/auth'
const site = 'https://www.joeltelling.com'
const ios = 'capacitor://localhost'
const cookieName = '__Host-dartscore'
const upstreamCookie = '__Secure-neon-auth.session_token'
export const config = { api: { bodyParser: { sizeLimit: '4kb' } } }

function sessionCookie(response: Response) {
  const value = response.headers.getSetCookie().find((c) => c.startsWith(upstreamCookie + '='))
  return value?.split(';')[0].slice(upstreamCookie.length + 1)
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const origin = req.headers.origin
  const native = origin === ios
  res.setHeader('Cache-Control', 'private, no-store')
  res.setHeader('Vary', 'Origin')
  if (!native && origin !== site) return res.status(403).end()
  if (native) {
    res.setHeader('Access-Control-Allow-Origin', ios)
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization')
    if (req.method === 'OPTIONS') return res.status(204).end()
  }
  if (req.method !== 'POST' || req.headers['content-type']?.split(';')[0] !== 'application/json')
    return res.status(400).end()
  const { action, email, password } = req.body ?? {}
  const headers = { origin: site, 'content-type': 'application/json' }
  const token = native
    ? req.headers.authorization?.match(/^Bearer ([A-Za-z0-9_-]+)$/)?.[1]
    : req.cookies[cookieName]
  let session = token ? Buffer.from(token, 'base64url').toString('utf8') : ''
  if (/[;\s\x00-\x1f]/.test(session)) return res.status(400).end()
  function persist(value: string, seconds: number) {
    if (!native)
      res.setHeader(
        'Set-Cookie',
        cookieName + '=' + value + '; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=' + seconds,
      )
  }
  function expired() {
    persist('', 0)
    return res.status(401).end()
  }
  const options = () => ({
    headers: { ...headers, cookie: upstreamCookie + '=' + session },
    redirect: 'error' as const,
    signal: AbortSignal.timeout(12000),
  })
  try {
    if (action === 'logout') {
      persist('', 0)
      if (session) await fetch(auth + '/sign-out', { ...options(), method: 'POST', body: '{}' })
      return res.status(204).end()
    }
    if (action === 'login') {
      if (
        typeof email !== 'string' ||
        typeof password !== 'string' ||
        email.length > 254 ||
        password.length > 128
      )
        return res.status(400).end()
      const login = await fetch(auth + '/sign-in/email', {
        method: 'POST',
        headers,
        body: JSON.stringify({ email, password }),
        redirect: 'error',
        signal: AbortSignal.timeout(12000),
      })
      if (!login.ok)
        return res.status(login.status === 429 ? 429 : login.status >= 500 ? 502 : 401).end()
      session = sessionCookie(login) ?? ''
      if (!session) return res.status(502).end()
    } else if (action !== 'session') return res.status(400).end()
    if (!session) return expired()
    const response = await fetch(auth + '/get-session', options())
    if (response.status === 401) return expired()
    if (!response.ok) return res.status(response.status === 429 ? 429 : 502).end()
    const body = await response.json()
    if (!body?.user) return expired()
    const jwt = response.headers.get('set-auth-jwt')
    if (!jwt) return res.status(502).end()
    const encoded = Buffer.from(sessionCookie(response) || session).toString('base64url')
    const ttl = Math.max(0, Math.floor((Date.parse(body.session.expiresAt) - Date.now()) / 1000))
    persist(encoded, ttl)
    return res.status(200).json({ email: body.user.email, jwt, ...(native ? { session: encoded } : {}) })
  } catch {
    return res.status(502).end()
  }
}
