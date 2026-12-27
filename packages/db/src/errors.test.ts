import { describe, expect, it } from 'vitest';

import { FORM_SLUG_UNIQUE, UNIQUE_INDEXES, USER_EMAIL_UNIQUE } from './constraints';
import {
  isCheckViolation,
  isForeignKeyViolation,
  isNotFound,
  isUnavailable,
  isUniqueViolation,
  violatedConstraint,
  violatedUniqueIndex,
} from './errors';

/**
 * The fixtures are not invented. They are what `@prisma/client@7.10.1` raised
 * against this schema, printed while provoking each violation in turn.
 */
const raised = (code: string, originalCode: string, originalMessage: string) => ({
  name: 'PrismaClientKnownRequestError',
  code,
  message: 'Invalid `prisma.user.create()` invocation',
  meta: {
    driverAdapterError: { name: 'DriverAdapterError', cause: { originalCode, originalMessage } },
  },
});

const duplicate = (name: string) => `duplicate key value violates unique constraint "${name}"`;
const typedDuplicate = raised('P2002', '23505', duplicate(USER_EMAIL_UNIQUE));
const rawDuplicate = raised('P2010', '23505', duplicate(USER_EMAIL_UNIQUE));
const typedCheck = raised(
  'P2039',
  '23514',
  'new row for relation "forms" violates check constraint "forms_slug_shape"',
);
const rawCheck = raised('P2010', '23514', typedCheck.meta.driverAdapterError.cause.originalMessage);
const trigger = raised(
  'P2039',
  '23514',
  'form_versions rows are immutable (version 1 of form cformfeedback000000000000)',
);
const typedForeignKey = raised(
  'P2003',
  '23503',
  'insert or update on table "forms" violates foreign key constraint "forms_owner_id_fkey"',
);
const notFound = {
  name: 'PrismaClientKnownRequestError',
  code: 'P2025',
  message: 'No record was found for an update.',
  meta: { modelName: 'User', operation: 'an update' },
};
const unreachable = {
  name: 'PrismaClientKnownRequestError',
  code: 'P1001',
  message: "Can't reach database server at 127.0.0.1:1",
  meta: {
    driverAdapterError: { name: 'DriverAdapterError', cause: { kind: 'DatabaseNotReachable' } },
  },
};

const everything = {
  typedDuplicate,
  rawDuplicate,
  typedCheck,
  rawCheck,
  trigger,
  typedForeignKey,
  notFound,
  unreachable,
  dropped: new Error('Connection terminated unexpectedly'),
  silent: new Error('Connection terminated due to connection timeout'),
  droppedMidTransaction: new Error(
    'Client has encountered a connection error and is not queryable',
  ),
  stopping: raised('P2010', '57P01', 'terminating connection due to administrator command'),
  plain: new Error('boom'),
  empty: {},
  null: null,
  undefined,
};

describe('each predicate recognises its own errors and no other', () => {
  it.each([
    ['isUniqueViolation', isUniqueViolation, ['typedDuplicate', 'rawDuplicate']],
    ['isCheckViolation', isCheckViolation, ['typedCheck', 'rawCheck', 'trigger']],
    ['isForeignKeyViolation', isForeignKeyViolation, ['typedForeignKey']],
    ['isNotFound', isNotFound, ['notFound']],
    [
      'isUnavailable',
      isUnavailable,
      ['unreachable', 'dropped', 'silent', 'droppedMidTransaction', 'stopping'],
    ],
  ] as const)('%s', (_name, predicate, expected) => {
    const matched = Object.entries(everything)
      .filter(([, error]) => predicate(error))
      .map(([name]) => name);
    expect(matched).toEqual(expected);
  });
});

describe('violatedUniqueIndex', () => {
  it.each(Object.values(UNIQUE_INDEXES))('matches %s and none of the others', (name) => {
    for (const code of ['P2002', 'P2010']) {
      const error = raised(code, '23505', duplicate(name));
      const matched = Object.values(UNIQUE_INDEXES).filter((other) =>
        violatedUniqueIndex(error, other),
      );
      expect(matched).toEqual([name]);
    }
  });

  it('refuses an error that names the constraint but is not a unique violation', () => {
    expect(violatedUniqueIndex(typedCheck, 'forms_slug_shape')).toBe(false);
    expect(violatedUniqueIndex(null, USER_EMAIL_UNIQUE)).toBe(false);
  });
});

describe('violatedConstraint', () => {
  it('reads the name Postgres quotes', () => {
    expect(violatedConstraint(typedCheck, 'forms_slug_shape')).toBe(true);
    expect(violatedConstraint(typedCheck, FORM_SLUG_UNIQUE)).toBe(false);
  });

  it('does not match a name inside a longer one', () => {
    expect(violatedConstraint(typedCheck, 'forms_slug')).toBe(false);
  });
});
