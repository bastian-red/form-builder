import type { ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

/**
 * Write `chunks` to the client at the pace it reads them.
 *
 * `pipeline` and not a loop that waits for `drain`: a client that leaves never drains, so the
 * loop waited for ever and held its place in the database. `pipeline` closes the generator.
 * Leaving is the client's right and is not logged; any other failure cuts the download short,
 * so half a file never looks complete.
 */
export async function sendCsv(
  response: ServerResponse,
  chunks: AsyncIterable<string>,
): Promise<void> {
  try {
    await pipeline(Readable.from(chunks), response);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ERR_STREAM_PREMATURE_CLOSE') return;
    console.error('[api] export failed mid-stream', error);
  }
}
