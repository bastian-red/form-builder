import { unstable_rethrow } from 'next/navigation';

/**
 * Run a server action, and answer `otherwise` when the call itself fails.
 *
 * An action returns its refusals, but offline the request never leaves and the promise
 * rejects. Inside a transition that replaces the page with the error page, and what was
 * typed goes with it.
 */
export async function reach<T>(action: () => Promise<T>, otherwise: T): Promise<T> {
  try {
    return await action();
  } catch (error) {
    // A redirect also arrives as an error, and belongs to Next.
    unstable_rethrow(error);
    return otherwise;
  }
}
