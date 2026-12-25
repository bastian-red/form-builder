/**
 * Input that has the right shape and that Postgres, or the stack, cannot take.
 * All of it used to answer 500.
 */
import type { SessionUser } from '@forms/shared';
import { mintServiceToken } from '@forms/shared/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  AUTH_SECRET,
  BRANCHING,
  boot,
  call,
  newAuthor,
  publishedForm,
  type Harness,
} from './support';

let harness: Harness;
let owner: SessionUser;
let form: { id: string; slug: string; versionId: string };

beforeAll(async () => {
  harness = await boot();
  owner = await newAuthor(harness.db, 'bad-input');
  form = await publishedForm(harness, owner, BRANCHING);
});

afterAll(async () => {
  await harness.db.user.deleteMany({ where: { id: owner.id } });
  await harness.close();
});

const refused = async (method: string, path: string, body: unknown, field: string) => {
  const reply = await call<{ code: string; fields: string[] }>(harness, method, path, {
    user: owner,
    body,
  });
  expect([path, reply.status, reply.body.code, reply.body.fields]).toEqual([
    path,
    400,
    'INVALID',
    [field],
  ]);
};

const saveDraft = (definition: unknown, field: string, revision = 1) =>
  refused('PUT', `/forms/${form.id}/draft`, { definition, revision }, field);

const answer = (value: unknown) => ({
  formVersionId: form.versionId,
  answers: { f_role0001: 'o_student1', f_score001: 9, f_note0001: value },
  currentFieldId: null,
  complete: true,
});

// A NUL, and half of a surrogate pair: neither fits in Postgres text or jsonb.
describe.each([
  ['a NUL', 'a\0b'],
  ['half an emoji', 'a\ud83db'],
])('%s', (_name, text) => {
  it('is refused in every free text of a draft, with the field named', async () => {
    const [role, team, score, note] = BRANCHING.fields;
    const withFirst = (field: object) => ({ ...BRANCHING, fields: [field, team, score, note] });
    const first = 'definition.fields.0';

    await saveDraft({ ...BRANCHING, title: text }, 'definition.title');
    await saveDraft({ ...BRANCHING, description: text }, 'definition.description');
    await saveDraft(
      { ...BRANCHING, ending: { title: text, message: '' } },
      'definition.ending.title',
    );
    await saveDraft(
      { ...BRANCHING, ending: { title: 'Done', message: text } },
      'definition.ending.message',
    );
    await saveDraft(withFirst({ ...role, title: text }), `${first}.title`);
    await saveDraft(withFirst({ ...role, description: text }), `${first}.description`);
    await saveDraft(
      withFirst({ ...role, options: [{ id: 'o_student1', label: text }] }),
      `${first}.options.0.label`,
    );
    await saveDraft(
      withFirst({
        ...role,
        jumps: [{ when: { op: 'eq', field: 'f_role0001', value: text }, to: 'end' }],
      }),
      `${first}.jumps.0.when.value`,
    );
    await saveDraft(
      withFirst({
        id: 'f_text0001',
        type: 'short_text',
        title: 'Name',
        required: false,
        maxLength: 50,
        placeholder: text,
      }),
      `${first}.placeholder`,
    );
  });

  it('is refused in an answer, a title, an account and a filter', async () => {
    const id = crypto.randomUUID();
    await refused('PUT', `/public/responses/${id}`, answer(text), 'answers.f_note0001');
    await refused('POST', '/forms', { title: text }, 'title');
    await refused(
      'POST',
      '/auth/sign-up',
      { email: 'nul@forms.test', name: text, password: 'long-enough-password' },
      'name',
    );
  });
});

it('refuses a NUL in a query string', async () => {
  const results = `/forms/${form.id}/results?filterField=f_role0001&filterValue=a%00b`;
  await refused('GET', results, undefined, 'filterValue');
  await refused('GET', `/forms/${form.id}/responses?cursor=a%00b`, undefined, 'cursor');
});

it('keeps whole emoji, tabs and line breaks', async () => {
  const text = 'Good 👍\n\tthanks';
  const id = crypto.randomUUID();
  const saved = await call(harness, 'PUT', `/public/responses/${id}`, { body: answer(text) });
  expect(saved.status).toBe(200);
  const row = await harness.db.response.findUniqueOrThrow({ where: { id } });
  expect(row.answers).toMatchObject({ f_note0001: text });
});

it('refuses a cursor whose id or date the database cannot read', async () => {
  const statusOf = async (raw: string) => {
    const cursor = Buffer.from(raw).toString('base64url');
    const path = `/forms/${form.id}/responses?cursor=${cursor}`;
    return (await call(harness, 'GET', path, { user: owner })).status;
  };
  expect(await statusOf(`2026-01-01T00:00:00.000Z|${'-'.repeat(36)}`)).toBe(400);
  expect(await statusOf('2026-01-01T00:00:00.000Z|\0')).toBe(400);
  expect(await statusOf(`-271821-04-20T00:00:00.000Z|${crypto.randomUUID()}`)).toBe(400);
  expect(await statusOf(`0000-01-01T00:00:00.000Z|${crypto.randomUUID()}`)).toBe(400);
  expect(await statusOf(`+275760-09-13T00:00:00.000Z|${crypto.randomUUID()}`)).toBe(200);
});

it('refuses a revision above what the column holds', async () => {
  await saveDraft(BRANCHING, 'revision', 2_147_483_648);
  const largest = await call(harness, 'PUT', `/forms/${form.id}/draft`, {
    user: owner,
    body: { definition: BRANCHING, revision: 2_147_483_647 },
  });
  expect(largest.status).toBe(409);
});

it('refuses conditions nested thousands of levels deep', async () => {
  const levels = 5000;
  const deep = `${'{"op":"not","of":'.repeat(levels)}{"op":"all","of":[]}${'}'.repeat(levels)}`;
  const [role, ...rest] = BRANCHING.fields;
  const definition = { ...BRANCHING, fields: [{ ...role, showIf: 'DEEP' }, ...rest] };
  const reply = await fetch(`${harness.base}/forms/${form.id}/draft`, {
    method: 'PUT',
    headers: {
      authorization: `Bearer ${mintServiceToken(owner, AUTH_SECRET)}`,
      'content-type': 'application/json',
    },
    // Spliced in as text: JSON.stringify would overflow on it here, in the test.
    body: JSON.stringify({ definition, revision: 1 }).replace('"DEEP"', deep),
  });
  expect(reply.status).toBe(400);
  expect(await reply.json()).toMatchObject({ fields: ['definition.fields.0.showIf'] });
});
