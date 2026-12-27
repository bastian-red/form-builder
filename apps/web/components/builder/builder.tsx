'use client';

/**
 * The builder: the spine with its logic gutter, the inspector, the preview, and
 * the draft's life cycle.
 *
 * **Autosave.** Every change marks the draft unsaved; 700 ms after the last
 * change it is sent with the revision it was based on. Only one save is in
 * flight; a change during a save is sent when it returns. A 409 means another
 * tab saved in between, and the builder stops saving and says so rather than
 * overwriting that tab's work.
 *
 * **Issues.** The analyzer runs here on every change -- the same function the
 * API runs before publishing -- so a broken jump is drawn broken the moment it
 * is made, and Publish says why it is disabled.
 */
import { analyze, hasErrors } from '@forms/form-logic';
import type {
  AnalyzerIssue,
  Field,
  FieldType,
  FormDefinition,
  VersionSummary,
} from '@forms/shared';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from 'react';

import {
  deleteFormAction,
  publishAction,
  saveDraftAction,
  type PublishActionResult,
  type SaveDraftResult,
} from '../../app/(build)/actions';
import {
  duplicateField,
  insertField,
  moveField,
  newField,
  removeField,
  updateField,
} from '../../lib/draft';
import { reach } from '../../lib/reach';
import { FormRunner } from '../respond/form-runner';
import { InsertPalette } from './insert-palette';
import { Inspector } from './inspector';
import { ENDING_ID, Spine } from './spine';

type SaveState = 'saved' | 'unsaved' | 'saving' | 'invalid' | 'conflict' | 'gone' | 'failed';

const SAVE_LABEL: Record<SaveState, { glyph: string; word: string }> = {
  saved: { glyph: '✓', word: 'Saved' },
  unsaved: { glyph: '•', word: 'Unsaved changes' },
  saving: { glyph: '↻', word: 'Saving' },
  invalid: { glyph: '⚠', word: 'Not saved: something is empty' },
  conflict: { glyph: '✕', word: 'Saved from another tab' },
  gone: { glyph: '✕', word: 'Not saved' },
  failed: { glyph: '✕', word: 'Not saved, retrying' },
};

/** The request never left the browser. */
const SAVE_NOT_SENT: SaveDraftResult = {
  ok: false,
  reason: 'failed',
  message: 'Not saved. Check your connection; the builder will retry.',
};
const PUBLISH_NOT_SENT: PublishActionResult = {
  ok: false,
  message: 'The form could not be published. Check your connection and try again.',
  issues: [],
};

interface Props {
  readonly formId: string;
  readonly slug: string;
  readonly initial: FormDefinition;
  readonly revision: number;
  readonly versions: readonly VersionSummary[];
  readonly unpublishedChanges: boolean;
  readonly publicUrl: string;
}

export function Builder({
  formId,
  slug,
  initial,
  revision: initialRevision,
  versions,
  unpublishedChanges,
  publicUrl,
}: Props) {
  const [definition, setDefinition] = useState(initial);
  const [selectedId, setSelectedId] = useState<string | null>(initial.fields[0]?.id ?? null);
  const [saveState, setSaveState] = useState<SaveState>('saved');
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [palette, setPalette] = useState<{ open: boolean; at: number }>({ open: false, at: 0 });
  const [showPreview, setShowPreview] = useState(false);
  const [published, setPublished] = useState<{ version: number | null; dirty: boolean }>({
    version: versions.at(-1)?.version ?? null,
    dirty: unpublishedChanges,
  });
  const [publishOutcome, setPublishOutcome] = useState<{
    kind: 'ok' | 'error';
    text: string;
    issues: AnalyzerIssue[];
  } | null>(null);
  const [publishing, startPublish] = useTransition();
  /** The form as it was before the last deleted question, until something else changes. */
  const [deleted, setDeleted] = useState<{
    id: string;
    position: number;
    before: FormDefinition;
  } | null>(null);

  const revision = useRef(initialRevision);
  const latest = useRef(definition);
  const sending = useRef<Promise<boolean> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const halted = useRef(false);
  const side = useRef<HTMLElement | null>(null);

  // Set once React has attached the handlers. The server-rendered builder looks
  // identical before hydration, and a "/" pressed in that window does nothing;
  // the E2E suite waits on this attribute rather than on a timeout.
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);

  const issues = useMemo(() => analyze(definition), [definition]);
  const errors = issues.filter((issue) => issue.severity === 'error');
  const issuesByField = useMemo(() => {
    const map = new Map<string, AnalyzerIssue[]>();
    for (const issue of issues) {
      if (issue.fieldId === null) continue;
      map.set(issue.fieldId, [...(map.get(issue.fieldId) ?? []), issue]);
    }
    return map;
  }, [issues]);
  const broken = useMemo(
    () =>
      new Set(
        issues
          .filter(
            (issue) =>
              (issue.code === 'backward_jump' || issue.code === 'dangling_ref') &&
              issue.fieldId !== null &&
              issue.ref !== null,
          )
          .map((issue) => `${issue.fieldId!}->${issue.ref!}`),
      ),
    [issues],
  );

  // --- Autosave ---------------------------------------------------------------
  /** Whether everything typed so far is saved. */
  const flush = useCallback((): Promise<boolean> => {
    const send = async (): Promise<boolean> => {
      setSaveState('saving');
      const sent = latest.current;
      const result = await reach(
        () => saveDraftAction(formId, sent, revision.current),
        SAVE_NOT_SENT,
      );
      if (result.ok) {
        revision.current = result.revision;
        setPublished((previous) => ({ ...previous, dirty: true }));
        // Changed while saving: send again.
        if (latest.current !== sent) return send();
        setSaveState('saved');
        setSaveMessage(null);
        return true;
      }
      setSaveMessage(result.message);
      if (result.reason === 'conflict' || result.reason === 'gone') {
        halted.current = true;
        setSaveState(result.reason);
      } else if (result.reason === 'invalid') {
        setSaveState('invalid');
      } else {
        setSaveState('failed');
        if (timer.current !== null) clearTimeout(timer.current);
        timer.current = setTimeout(() => void flush(), 4000);
      }
      return false;
    };
    if (halted.current) return Promise.resolve(false);
    // One at a time. Whoever asks during a save waits for it: Publish did not, and
    // reported a save that was going well as one that had failed.
    sending.current ??= send().finally(() => {
      sending.current = null;
    });
    return sending.current;
  }, [formId]);

  const change = useCallback(
    (next: FormDefinition | ((previous: FormDefinition) => FormDefinition)) => {
      setDefinition((previous) => {
        const value = typeof next === 'function' ? next(previous) : next;
        latest.current = value;
        return value;
      });
      setDeleted(null);
      if (halted.current) return;
      setSaveState('unsaved');
      setPublishOutcome(null);
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = setTimeout(() => void flush(), 700);
    },
    [flush],
  );

  // Leaving with unsaved work asks first.
  useEffect(() => {
    const guard = (event: BeforeUnloadEvent) => {
      if (saveState !== 'saved') event.preventDefault();
    };
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [saveState]);

  // "/" opens the palette from anywhere that is not a text box.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)
        return;
      event.preventDefault();
      const at = definition.fields.findIndex((field) => field.id === selectedId);
      setPalette({ open: true, at: at === -1 ? definition.fields.length : at + 1 });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [definition.fields, selectedId]);

  // --- Edits ----------------------------------------------------------------------
  const selectedIndex = definition.fields.findIndex((field) => field.id === selectedId);
  const selected = selectedIndex === -1 ? undefined : definition.fields[selectedIndex];

  const insert = (type: FieldType, at: number) => {
    const field = newField(type);
    change((previous) => insertField(previous, at, field));
    setSelectedId(field.id);
  };

  /** On a narrow screen the inspector is under the sheet, so a choice has to lead there. */
  const select = (id: string | null) => {
    setSelectedId(id);
    if (window.matchMedia('(max-width: 900px)').matches)
      requestAnimationFrame(() => side.current?.scrollIntoView());
  };

  const publish = () => {
    startPublish(async () => {
      if (timer.current !== null) clearTimeout(timer.current);
      if (saveState !== 'saved' && !(await flush())) {
        setPublishOutcome({
          kind: 'error',
          text: 'Save the draft first: it has unsaved changes that could not be saved.',
          issues: [],
        });
        return;
      }
      const outcome = await reach(() => publishAction(formId), PUBLISH_NOT_SENT);
      if (outcome.ok) {
        setPublished({ version: outcome.result.version, dirty: false });
        setPublishOutcome({
          kind: 'ok',
          text: outcome.result.created
            ? `Published version ${String(outcome.result.version)}. New respondents get it now.`
            : `Version ${String(outcome.result.version)} is already live; nothing changed.`,
          issues: outcome.result.warnings,
        });
      } else {
        setPublishOutcome({ kind: 'error', text: outcome.message, issues: outcome.issues });
      }
    });
  };

  const save = SAVE_LABEL[saveState];
  const status =
    published.version === null
      ? 'Never published'
      : published.dirty
        ? `Version ${String(published.version)} live, unpublished changes`
        : `Version ${String(published.version)} live`;

  return (
    <div
      className="builder"
      data-preview={showPreview || undefined}
      data-ready={ready || undefined}
    >
      <div className="builder-bar">
        <label className="builder-title-field">
          <span className="sr-only">Form title</span>
          <input
            className="builder-title"
            value={definition.title}
            maxLength={120}
            onChange={(event) => change((previous) => ({ ...previous, title: event.target.value }))}
          />
        </label>
        <p className="builder-save" data-state={saveState} role="status">
          <span aria-hidden="true">{save.glyph} </span>
          {save.word}
        </p>
        <p className="builder-status">{status}</p>
        <div className="builder-actions">
          {published.version === null ? null : (
            <>
              <Link className="button button-quiet" href={`/forms/${formId}/results`}>
                Results
              </Link>
              <a className="button button-quiet" href={`/f/${slug}`} target="_blank" rel="noopener">
                Open form<span className="sr-only"> (opens in a new tab)</span>
              </a>
            </>
          )}
          <button
            className="button"
            type="button"
            aria-pressed={showPreview}
            onClick={() => setShowPreview((value) => !value)}
          >
            Preview
          </button>
          <button
            className="button button-primary"
            type="button"
            onClick={publish}
            disabled={
              publishing || hasErrors(issues) || saveState === 'conflict' || saveState === 'gone'
            }
            aria-describedby="publish-why"
          >
            {publishing ? 'Publishing' : 'Publish'}
          </button>
          <span id="publish-why" className="builder-why">
            {errors.length > 0 ? (
              <>
                <span aria-hidden="true">✕ </span>
                {errors.length === 1
                  ? '1 problem to fix'
                  : `${String(errors.length)} problems to fix`}
              </>
            ) : null}
          </span>
        </div>
      </div>

      {['conflict', 'gone', 'invalid', 'failed'].includes(saveState) ? (
        <div
          className={`notice builder-notice${saveState === 'conflict' || saveState === 'gone' ? ' notice-danger' : ''}`}
          role="alert"
        >
          <span aria-hidden="true">{save.glyph}</span>
          <span>{saveMessage}</span>
          {saveState === 'conflict' ? (
            <button className="button" type="button" onClick={() => window.location.reload()}>
              Reload the latest version
            </button>
          ) : null}
        </div>
      ) : null}

      {deleted === null ? null : (
        <div className="notice builder-notice" role="status">
          <span>Question {deleted.position + 1} was deleted.</span>
          {/* Focused, because the button that was pressed went with the question. */}
          <button
            key={deleted.id}
            className="button"
            type="button"
            autoFocus
            onClick={() => {
              change(deleted.before);
              setSelectedId(deleted.id);
            }}
          >
            Undo
          </button>
        </div>
      )}

      {publishOutcome === null ? null : (
        <div
          className={`notice builder-notice${publishOutcome.kind === 'error' ? ' notice-danger' : ''}`}
          role="status"
        >
          <span aria-hidden="true">{publishOutcome.kind === 'ok' ? '✓' : '✕'}</span>
          <div>
            <p>{publishOutcome.text}</p>
            {publishOutcome.issues.length > 0 ? (
              <ul className="builder-issues">
                {publishOutcome.issues.map((issue, index) => (
                  <li key={index}>
                    <span aria-hidden="true">{issue.severity === 'error' ? '✕ ' : '⚠ '}</span>
                    {issue.message}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        </div>
      )}

      <div className="builder-body">
        <section className="builder-sheet" aria-label="Questions and logic">
          {definition.fields.length === 0 ? (
            <div className="builder-empty">
              <p className="builder-empty-title">An empty sheet.</p>
              <p className="muted">
                Add the first question. Press <kbd>/</kbd> anywhere to choose its type.
              </p>
            </div>
          ) : null}
          <button
            className="block-body sheet-start"
            type="button"
            aria-pressed={selectedId === null}
            onClick={() => select(null)}
          >
            <span className="block-head">
              <span className="block-number mono" aria-hidden="true">
                ▸
              </span>
              <span className="block-type">Start: welcome text, public link</span>
            </span>
            <span className="block-title">
              {definition.description ?? 'Opens on the first question'}
            </span>
          </button>
          <Spine
            definition={definition}
            selectedId={selectedId}
            issuesByField={issuesByField}
            broken={broken}
            onSelect={select}
            onMove={(from, to) => change((previous) => moveField(previous, from, to))}
            onInsert={(at) => setPalette({ open: true, at })}
          />
        </section>

        <aside
          ref={side}
          className="builder-side"
          aria-label={showPreview ? 'Preview' : 'Inspector'}
        >
          {showPreview ? (
            <div className="preview-frame">
              <FormRunner definition={definition} versionId={null} mode="preview" />
            </div>
          ) : selected !== undefined ? (
            <Inspector
              key={selected.id}
              field={selected}
              position={selectedIndex}
              definition={definition}
              onChange={(next: Field) =>
                change((previous) => updateField(previous, selected.id, () => next))
              }
              onDuplicate={() => {
                const { definition: next, copyId } = duplicateField(definition, selected.id);
                change(next);
                setSelectedId(copyId);
              }}
              onDelete={() => {
                const neighbour =
                  definition.fields[selectedIndex + 1] ?? definition.fields[selectedIndex - 1];
                change((previous) => removeField(previous, selected.id));
                setSelectedId(neighbour?.id ?? null);
                setDeleted({ id: selected.id, position: selectedIndex, before: definition });
              }}
              onInsertBelow={() => setPalette({ open: true, at: selectedIndex + 1 })}
            />
          ) : selectedId === ENDING_ID ? (
            <EndingEditor definition={definition} onChange={change} />
          ) : (
            <FormSettings
              formId={formId}
              definition={definition}
              onChange={change}
              publicUrl={publicUrl}
              published={published.version !== null}
              responses={versions.reduce((sum, version) => sum + version.responses, 0)}
            />
          )}
        </aside>
      </div>

      <InsertPalette
        open={palette.open}
        position={palette.at}
        onPick={(type) => insert(type, palette.at)}
        onClose={() => setPalette((previous) => ({ ...previous, open: false }))}
      />
    </div>
  );
}

function EndingEditor({
  definition,
  onChange,
}: {
  readonly definition: FormDefinition;
  readonly onChange: (next: FormDefinition) => void;
}) {
  return (
    <div className="inspector">
      <h2 className="inspector-title">Ending</h2>
      <section className="inspector-section" aria-label="Ending screen">
        <label className="field">
          <span className="field-label">Title</span>
          <input
            className="field-input"
            maxLength={120}
            value={definition.ending.title}
            onChange={(event) =>
              onChange({
                ...definition,
                ending: { ...definition.ending, title: event.target.value },
              })
            }
          />
        </label>
        <label className="field">
          <span className="field-label">Message</span>
          <textarea
            className="field-input"
            rows={3}
            maxLength={1000}
            value={definition.ending.message}
            onChange={(event) =>
              onChange({
                ...definition,
                ending: { ...definition.ending, message: event.target.value },
              })
            }
          />
        </label>
      </section>
    </div>
  );
}

function FormSettings({
  formId,
  definition,
  onChange,
  publicUrl,
  published,
  responses,
}: {
  readonly formId: string;
  readonly definition: FormDefinition;
  readonly onChange: (next: FormDefinition) => void;
  readonly publicUrl: string;
  readonly published: boolean;
  readonly responses: number;
}) {
  const [copied, setCopied] = useState<boolean | null>(null);
  const [deleteFailed, setDeleteFailed] = useState(false);
  const [deleting, startDelete] = useTransition();

  const remove = () => {
    const answers =
      responses === 0
        ? ''
        : ` and its ${String(responses)} ${responses === 1 ? 'response' : 'responses'}`;
    if (!window.confirm(`Delete “${definition.title}”${answers}? This cannot be undone.`)) return;
    startDelete(async () => setDeleteFailed(!(await reach(() => deleteFormAction(formId), false))));
  };

  return (
    <div className="inspector">
      <h2 className="inspector-title">Form</h2>
      <section className="inspector-section" aria-label="Form settings">
        <label className="field">
          <span className="field-label">Welcome text</span>
          <span className="field-hint">
            When set, respondents see the title and this text before the first question.
          </span>
          <textarea
            className="field-input"
            rows={3}
            maxLength={1000}
            value={definition.description ?? ''}
            onChange={(event) => {
              const next = { ...definition };
              if (event.target.value === '') delete next.description;
              else next.description = event.target.value;
              onChange(next);
            }}
          />
        </label>
        <div className="field">
          <span className="field-label">Public link</span>
          <span className="field-hint">
            {published ? 'Share this with respondents.' : 'Live once you publish.'}
          </span>
          <code className="mono inspector-link">{publicUrl}</code>
          <button
            className="button inspector-copy"
            type="button"
            onClick={() => {
              // Refused without a permission, and absent without HTTPS.
              void Promise.resolve(navigator.clipboard?.writeText(publicUrl).then(() => true))
                .catch(() => false)
                .then((done) => setCopied(done === true));
            }}
          >
            Copy link
          </button>
          <span className="field-hint" role="status">
            {copied === null
              ? null
              : copied
                ? 'Copied.'
                : 'Could not copy. Select the link and copy it by hand.'}
          </span>
        </div>
      </section>
      <section className="inspector-section" aria-label="Delete this form">
        <button
          className="button button-danger inspector-copy"
          type="button"
          onClick={remove}
          disabled={deleting}
        >
          {deleting ? 'Deleting' : 'Delete form'}
        </button>
        {deleteFailed ? (
          <p className="form-error" role="alert">
            Not deleted. Check your connection and try again.
          </p>
        ) : null}
      </section>
      <p className="field-hint">
        Select a question on the sheet to edit it, or the Ending to edit the closing screen.
      </p>
    </div>
  );
}
