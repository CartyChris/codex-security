import { NextResponse } from 'next/server'

type OpenRouterModel = { id: string; name?: string; context_length?: number }

export async function GET(request: Request) {
  // The key is optional because the catalog is public. When sent, it travels in a header
  // so it never lands in request URLs or access logs.
  const key = request.headers.get('x-openrouter-key')?.trim() || process.env.OPENROUTER_API_KEY
  try {
    const response = await fetch('https://openrouter.ai/api/v1/models', key ? { headers: { Authorization: `Bearer ${key}` }, cache: 'no-store' } : { next: { revalidate: 3600 } })
    const data = await response.json()
    if (!response.ok) return NextResponse.json({ error: data?.error?.message || 'Could not load model catalog.' }, { status: response.status })
    const models = ((data.data || []) as OpenRouterModel[]).map(({ id, name, context_length }) => ({ id, name, context_length }))
    return NextResponse.json({ data: models })
  } catch {
    return NextResponse.json({ error: 'Model catalog is unavailable.' }, { status: 502 })
  }
}
