import type { Metadata } from 'next';

import { AppBar } from '../../../../../components/app-bar';
import { Builder } from '../../../../../components/builder/builder';
import { appBaseUrl } from '../../../../../lib/config';
import { loadForm } from '../../../../../lib/form';

type Params = Promise<{ id: string }>;

const load = async (params: Params) => {
  const { id } = await params;
  return loadForm(id, `/forms/${id}/edit`);
};

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  return { title: `Build: ${(await load(params)).detail.draft.title}` };
}

export default async function EditPage({ params }: { params: Params }) {
  const { user, detail } = await load(params);

  return (
    <>
      <AppBar
        user={user}
        trail={[
          { label: detail.draft.title, href: `/forms/${detail.id}/edit` },
          { label: 'Build' },
        ]}
      />
      <main id="main" className="builder-page">
        <h1 className="sr-only">Build “{detail.draft.title}”</h1>
        <Builder
          formId={detail.id}
          slug={detail.slug}
          initial={detail.draft}
          revision={detail.revision}
          versions={detail.versions}
          unpublishedChanges={detail.unpublishedChanges}
          publicUrl={`${appBaseUrl}/f/${detail.slug}`}
        />
      </main>
    </>
  );
}
