import 'server-only';

import { formDetailSchema, idSchema } from '@forms/shared';
import { notFound } from 'next/navigation';
import { cache } from 'react';

import { ApiError, apiFetch } from './api';
import { requireUser } from './session';

/**
 * One of the author's forms, or the 404 page. Cached for the request, because the tab's
 * title and the page both need it. `next` is where a sign-in comes back to.
 */
export const loadForm = cache(async (id: string, next: string) => {
  const user = await requireUser(next);
  if (!idSchema.safeParse(id).success) notFound();
  try {
    return { user, detail: await apiFetch(user, `/forms/${id}`, formDetailSchema) };
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) notFound();
    throw error;
  }
});
