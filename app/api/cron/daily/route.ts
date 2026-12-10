import { NextResponse } from 'next/server'
import { runDailyJobs } from '@/lib/bookings/daily'

export const maxDuration = 60

// Chamada pela Vercel uma vez por dia (vercel.json), com o CRON_SECRET.
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const result = await runDailyJobs()
  console.log('[cron daily]', JSON.stringify(result))
  return NextResponse.json(result, { status: result.errors.length ? 500 : 200 })
}
