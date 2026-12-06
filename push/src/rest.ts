// Rest alarm on the lock screen: one Durable Object per phone holds the pending rest alarm and
// uses its alarm() to send a few pushes at the end of rest (repeat until the app cancels it).
import { sendPush, type VapidKeys } from './webpush';
import type { Entry } from './schedule';

export interface RestJob { sub: Entry['sub']; at: number; title: string; body: string; sent: number }
/** Push times after the end of rest, in ms: ring, then two repeats. */
export const REPEATS = [0, 20_000, 40_000];

export function validateRest(b: unknown, now = Date.now()): string | null {
  const r = b as { endpoint?: string; at?: number; title?: string; body?: string };
  if (typeof r?.endpoint !== 'string') return 'missing endpoint';
  if (typeof r.at !== 'number' || r.at < now - 5_000 || r.at > now + 30 * 60_000) return 'bad time';
  if (typeof r.title !== 'string' || r.title.length > 80 || typeof r.body !== 'string' || r.body.length > 200) return 'bad text';
  return null;
}

interface Env { VAPID_PUBLIC_KEY: string; VAPID_PRIVATE_KEY: string; VAPID_SUBJECT: string }

export class RestTimer {
  constructor(private state: DurableObjectState, private env: Env) {}

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/arm') {
      const job = (await req.json()) as RestJob;
      job.sent = 0;
      await this.state.storage.put('job', job);
      await this.state.storage.setAlarm(job.at + REPEATS[0]);
      return new Response('armed');
    }
    if (url.pathname === '/cancel') {
      await this.state.storage.deleteAlarm();
      await this.state.storage.delete('job');
      return new Response('cancelled');
    }
    return new Response('not found', { status: 404 });
  }

  async alarm(): Promise<void> {
    const job = (await this.state.storage.get('job')) as RestJob | undefined;
    if (!job) return;
    const v: VapidKeys = { publicKey: this.env.VAPID_PUBLIC_KEY, privateKey: this.env.VAPID_PRIVATE_KEY, subject: this.env.VAPID_SUBJECT };
    const n = job.sent;
    const status = await sendPush(job.sub, { title: job.title, body: job.body, tag: `rest-${n}`, kind: 'rest', url: './#/session' }, v, 120);
    job.sent = n + 1;
    if (status === 404 || status === 410 || job.sent >= REPEATS.length) { await this.state.storage.delete('job'); return; }
    await this.state.storage.put('job', job);
    await this.state.storage.setAlarm(job.at + REPEATS[job.sent]);
  }
}
