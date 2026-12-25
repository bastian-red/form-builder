import { describe, expect, it } from 'vitest';

import {
  MAX_CONDITION_DEPTH,
  MAX_CONDITION_NODES,
  conditionSchema,
  emptyDefinition,
  fieldSchema,
  formDefinitionSchema,
  type Condition,
} from './definition';
import { newFieldId, newOptionId } from './ids';

describe('formDefinitionSchema', () => {
  it('accepts the definition a new form starts from', () => {
    expect(formDefinitionSchema.parse(emptyDefinition('Untitled form')).fields).toEqual([]);
  });

  it('accepts a draft whose logic is wrong, because refusing to save loses work', () => {
    // A jump to a question that does not exist is the analyzer's problem at
    // publish time. The schema only checks shape.
    const draft = {
      ...emptyDefinition('Draft'),
      fields: [
        {
          id: 'f_aaaaaaaa',
          type: 'yes_no',
          title: 'Ready?',
          required: false,
          jumps: [{ when: { op: 'all', of: [] }, to: 'f_zzzzzzzz' }],
        },
      ],
    };
    expect(formDefinitionSchema.safeParse(draft).success).toBe(true);
  });

  it('makes a required statement unrepresentable', () => {
    const statement = { id: 'f_aaaaaaaa', type: 'statement', title: 'Welcome', required: true };
    expect(fieldSchema.safeParse(statement).success).toBe(false);
    expect(fieldSchema.safeParse({ ...statement, required: false }).success).toBe(true);
  });

  it('refuses an id that a person could have typed', () => {
    const field = { id: 'question-1', type: 'nps', title: 'Recommend us?', required: true };
    expect(fieldSchema.safeParse(field).success).toBe(false);
  });
});

describe('conditionSchema', () => {
  const answered: Condition = { op: 'answered', field: 'f_aaaaaaaa' };

  function nested(depth: number): Condition {
    let condition = answered;
    for (let i = 1; i < depth; i += 1) condition = { op: 'not', of: condition };
    return condition;
  }

  const messageFor = (condition: Condition) =>
    conditionSchema.safeParse(condition).error?.issues.map((issue) => issue.message);

  it('accepts nesting up to the bound', () => {
    expect(conditionSchema.safeParse(nested(MAX_CONDITION_DEPTH)).success).toBe(true);
  });

  it('refuses a tree deeper than the bound, which would otherwise be evaluated recursively', () => {
    for (const depth of [MAX_CONDITION_DEPTH + 1, 2_000, 50_000]) {
      expect(messageFor(nested(depth)), String(depth)).toEqual([
        'conditions can be nested at most 6 levels deep',
      ]);
    }
  });

  it('refuses more rules than the bound', () => {
    const rules = (count: number): Condition => ({
      op: 'any',
      of: [
        { op: 'all', of: Array.from({ length: 30 }, () => answered) },
        { op: 'all', of: Array.from({ length: count - 33 }, () => answered) },
      ],
    });
    expect(messageFor(rules(MAX_CONDITION_NODES))).toBeUndefined();
    expect(messageFor(rules(MAX_CONDITION_NODES + 1))).toEqual([
      'a condition can have at most 64 rules',
    ]);
  });

  it('refuses includes with a value that is not an option id', () => {
    expect(
      conditionSchema.safeParse({ op: 'includes', field: 'f_aaaaaaaa', value: 'Manager' }).success,
    ).toBe(false);
  });
});

describe('ids', () => {
  it('have the shape the schema accepts', () => {
    expect(newFieldId()).toMatch(/^f_[a-z0-9]{8}$/u);
    expect(newOptionId()).toMatch(/^o_[a-z0-9]{8}$/u);
  });

  it('redraw bytes at or above 252, so every character is equally likely', () => {
    // 252..255 would map to 0..3 a second time; a source that only ever returns
    // them must never produce a character from them.
    let calls = 0;
    const source = (length: number) => {
      calls += 1;
      return new Uint8Array(length).fill(calls === 1 ? 255 : 10);
    };
    expect(newFieldId(source)).toBe('f_aaaaaaaa');
    expect(calls).toBe(2);
  });
});
