import { processPaystackInitialize, type PaystackEnv } from '../../api/_lib/paystack.js'

export const config = {
  path: '/api/paystack/initialize',
}

function jsonResponse(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

export async function handleNetlifyPaystackInitialize(
  req: Request,
  env: PaystackEnv = process.env,
  overrides?: {
    fetchImpl?: typeof fetch
    verifyUser?: (token: string, supabaseUrl: string, supabaseKey: string) => Promise<{ id: string; email: string } | null>
  },
): Promise<Response> {
  let body: Record<string, unknown> = {}
  if (req.method === 'POST') {
    try {
      const parsed = await req.json()
      if (parsed && typeof parsed === 'object') body = parsed as Record<string, unknown>
    } catch {
      body = {}
    }
  }
  const result = await processPaystackInitialize({
    method: req.method,
    authHeader: req.headers.get('authorization') ?? undefined,
    body,
    env,
    fetchImpl: overrides?.fetchImpl,
    verifyUser: overrides?.verifyUser,
  })
  return jsonResponse(result.status, result.body)
}

export default async (req: Request): Promise<Response> => handleNetlifyPaystackInitialize(req)
