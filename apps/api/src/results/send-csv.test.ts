import { once } from 'node:events';
import { createServer, get, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterEach, expect, it, vi } from 'vitest';

import { sendCsv } from './send-csv';

const PAGE = 'x'.repeat(256 * 1024);
const closers: (() => void)[] = [];

afterEach(() => {
  for (const close of closers.splice(0)) close();
  vi.restoreAllMocks();
});

/** Serve `chunks` to one client; `finished` settles when `sendCsv` returns. */
async function serve(chunks: AsyncGenerator<string>) {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const done = Promise.withResolvers<void>();
  const server = createServer((_request, response) => {
    sendCsv(response, chunks).then(done.resolve, done.reject);
  }).listen(0, '127.0.0.1');
  closers.push(() => server.close());
  await once(server, 'listening');
  const request = get({ host: '127.0.0.1', port: (server.address() as AddressInfo).port });
  const [reply] = (await once(request, 'response')) as [IncomingMessage];
  return { reply, finished: done.promise, errors };
}

it('stops reading the database when the client leaves mid-download', async () => {
  let closed = false;
  async function* endless() {
    try {
      for (;;) yield PAGE;
    } finally {
      closed = true;
    }
  }
  const { reply, finished, errors } = await serve(endless());
  // Nobody reads the body, so the socket fills and the server waits for it to drain.
  await new Promise((resolve) => setTimeout(resolve, 100));
  reply.on('error', () => undefined).destroy();
  await finished;
  expect(closed).toBe(true);
  expect(errors).not.toHaveBeenCalled();
});

it('delivers every chunk to a client that reads slowly', async () => {
  async function* pages() {
    for (let i = 0; i < 12; i += 1) yield PAGE;
  }
  const { reply, finished } = await serve(pages());
  let bytes = 0;
  for await (const chunk of reply) bytes += (chunk as Buffer).length;
  await finished;
  expect(bytes).toBe(12 * PAGE.length);
});

it('cuts the download short, and logs why, when a page cannot be read', async () => {
  async function* failing() {
    yield PAGE;
    throw new Error('the database went away');
  }
  const { reply, finished, errors } = await serve(failing());
  await expect(
    (async () => {
      for await (const chunk of reply) void chunk;
    })(),
  ).rejects.toThrow('aborted');
  await finished;
  expect(errors).toHaveBeenCalledOnce();
});
