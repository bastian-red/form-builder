/**
 * The API when Redis or Postgres goes away while it runs, and when it is stopped.
 *
 * This starts the built program, because the question is whether the PROCESS lives and
 * which code it exits with.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { connect } from 'node:net';
import { join } from 'node:path';

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { proxyTo } from './proxy';
import {
  ADA,
  boot,
  BRANCHING,
  call,
  DATABASE_URL,
  loadSeed,
  publishedForm,
  randomAddress,
  REDIS_URL,
  type Harness,
} from './support';

const PORT = 4105;

let harness: Harness;
let formId: string;
let slug: string;
let postgres: Awaited<ReturnType<typeof proxyTo>>;
let redis: Awaited<ReturnType<typeof proxyTo>>;
let child: ChildProcess;
let output = '';
/** The program under test, in the shape `call` takes. */
let api: Harness;

async function start(): Promise<void> {
  output = '';
  child = spawn(process.execPath, [join(__dirname, '../dist/main.js')], {
    env: {
      ...process.env,
      DATABASE_URL: postgres.url,
      REDIS_URL: redis.url,
      PORT: '',
      API_PORT: String(PORT),
    },
  });
  for (const stream of [child.stdout, child.stderr])
    stream?.on('data', (data) => (output += String(data)));
  await healthy();
}

async function healthy(): Promise<void> {
  for (const deadline = Date.now() + 20_000; Date.now() < deadline;) {
    if ((await fetch(`${api.base}/health`).catch(() => null))?.ok) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`the API never became healthy; output: ${output}`);
}

/** The exit code, or a timeout at the ten seconds Docker allows. */
async function stop(): Promise<number | string | null> {
  child.kill('SIGTERM');
  await once(child, 'exit', { signal: AbortSignal.timeout(10_000) });
  return child.exitCode ?? child.signalCode;
}

async function without<T>(
  server: { cut(): void; restore(): Promise<void> },
  run: () => Promise<T>,
) {
  server.cut();
  try {
    return await run();
  } finally {
    await server.restore();
  }
}

const signIn = (address: string) =>
  call(api, 'POST', '/auth/sign-in', {
    address,
    body: { email: ADA.email, password: 'not the password' },
  });

beforeAll(async () => {
  harness = await boot();
  await loadSeed(harness.db);
  api = { ...harness, base: `http://127.0.0.1:${String(PORT)}` };
  ({ id: formId, slug } = await publishedForm(harness, ADA, BRANCHING));
  postgres = await proxyTo(DATABASE_URL);
  redis = await proxyTo(REDIS_URL);
});

afterEach(() => {
  child.kill('SIGKILL');
});

afterAll(async () => {
  postgres.cut();
  redis.cut();
  await harness.db.form.delete({ where: { id: formId } });
  await harness.close();
});

describe('without Redis', () => {
  it('works, sign-in still has a budget, and it stops cleanly', async () => {
    await start();
    await without(redis, async () => {
      const form = await call(api, 'GET', `/public/forms/${slug}`);
      const results = await call(api, 'GET', `/forms/${formId}/results`, { user: ADA });
      const created = await call<{ id: string }>(api, 'POST', '/forms', {
        user: ADA,
        body: { title: 'made in an outage' },
      });
      expect([form.status, results.status, created.status]).toEqual([200, 200, 201]);
      await harness.db.form.delete({ where: { id: created.body.id } });

      const address = randomAddress();
      const statuses: number[] = [];
      for (let i = 0; i < 11; i += 1) statuses.push((await signIn(address)).status);
      expect(statuses).toEqual([...Array<number>(10).fill(400), 429]);

      expect(await stop(), output).toBe(0);
    });
  });
});

describe('without Postgres', () => {
  it('answers 503 with a sentence, recovers, and stops cleanly', async () => {
    await start();
    await without(postgres, async () => {
      const replies = [
        await call(api, 'GET', '/forms', { user: ADA }),
        await call(api, 'GET', `/public/forms/${slug}`),
        await call(api, 'GET', `/forms/${formId}/results`, { user: ADA }),
        await signIn(randomAddress()),
      ];
      expect(replies.map(({ status, body }) => [status, body])).toEqual(
        replies.map(() => [
          503,
          { code: 'UNAVAILABLE', message: 'The database is not answering. Try again in a moment.' },
        ]),
      );
    });
    await healthy();
    expect((await call(api, 'GET', '/forms', { user: ADA })).status).toBe(200);
    await without(postgres, async () => expect(await stop(), output).toBe(0));
  });
});

describe('a stop', () => {
  it('is not held up by a connection nobody used', async () => {
    await start();
    const silent = connect(PORT, '127.0.0.1');
    silent.on('error', () => undefined);
    await once(silent, 'connect');
    expect(await stop()).toBe(0);
    silent.destroy();
  });
});
