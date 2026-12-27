/**
 * The browser loses its connection. A server action's call then rejects, and what must
 * survive is the page and what was typed in it.
 */
import { DEMO_FORM_SLUG, expect, openBuilder, signUpFresh, test } from '../fixtures';

test('the builder keeps an edit made offline and saves it on return', async ({ page }) => {
  await signUpFresh(page, 'offline');
  await openBuilder(page, 'Before');
  const title = page.getByLabel('Form title');
  const save = page.locator('.builder-save');

  await page.context().setOffline(true);
  await title.fill('Typed offline');
  await expect(save).toHaveText(/Not saved, retrying/u);
  await title.fill('Typed offline, twice');

  await page.context().setOffline(false);
  await expect(save).toHaveText(/✓ Saved/u);
  await page.reload();
  await expect(title).toHaveValue('Typed offline, twice');
  await expect(page).toHaveTitle(/Build: Typed offline, twice/u);
});

test('publishing offline says so, and the builder is still there', async ({ page }) => {
  await signUpFresh(page, 'offline-publish');
  await openBuilder(page, 'To publish');
  await page.getByRole('button', { name: /Add a question/u }).click();
  await page.keyboard.press('Enter');
  await expect(page.locator('.block')).toHaveCount(1);
  await expect(page.locator('.builder-save')).toHaveText(/✓ Saved/u);

  await page.context().setOffline(true);
  await page.getByRole('button', { name: 'Publish' }).click();
  await expect(page.getByText('The form could not be published.')).toBeVisible();
  await expect(page.locator('.block')).toHaveCount(1);
  await page.context().setOffline(false);
  await page.getByRole('button', { name: 'Publish' }).click();
  await expect(page.getByText('Published version 1.')).toBeVisible();
});

test('publishing in the middle of a save waits for it', async ({ page }) => {
  await signUpFresh(page, 'publish-early');
  await openBuilder(page, 'In a hurry');
  await page.getByRole('button', { name: /Add a question/u }).click();
  await page.keyboard.press('Enter');
  await expect(page.locator('.builder-save')).toHaveText(/✓ Saved/u);

  await page.route('**/edit', async (route) => {
    if (route.request().method() === 'POST') await new Promise((done) => setTimeout(done, 1500));
    await route.continue();
  });
  await page.getByLabel('Form title').fill('In a hurry, renamed');
  await expect(page.locator('.builder-save')).toHaveText(/Saving/u);
  await page.getByRole('button', { name: 'Publish' }).click();
  await expect(page.getByText('Published version 1.')).toBeVisible();
});

test('a respondent who goes offline keeps the answers and can send them later', async ({
  page,
}) => {
  await page.goto(`/f/${DEMO_FORM_SLUG}`);
  await expect(page.locator('.respond-page[data-ready]')).toBeVisible();
  await page.getByRole('button', { name: 'Start' }).click();
  await page.keyboard.press('Enter');
  await page.context().setOffline(true);

  const submit = page.getByRole('button', { name: /Submit/u });
  const heading = page.getByRole('heading', { level: 1 });
  const box = page.getByRole('textbox');
  // Answers whatever is asked, up to the last question.
  for (;;) {
    const asked = await heading.innerText();
    const choice = page.locator('.respond-choice, .respond-scale-step').first();
    if (await choice.isVisible()) await choice.click();
    else if (await box.isVisible())
      await box.fill((await box.getAttribute('type')) === 'email' ? 'ann@example.test' : '3');
    if (await submit.isVisible()) break;
    await page.locator('.respond-ok').click();
    await expect(heading).not.toHaveText(asked, { useInnerText: true });
  }
  await submit.click();
  await expect(page.locator('.respond-error')).toHaveText(/could not be sent/u);

  await page.context().setOffline(false);
  await submit.click();
  await expect(page.locator('.respond-end')).toBeVisible();
});
