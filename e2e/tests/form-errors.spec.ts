import { DEMO_EMAIL, expect, signUpFresh, test } from '../fixtures';

/** React 19 clears a form once its action finishes, even when it came back with an error. */
test('a failed sign-in keeps the email', async ({ page }) => {
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill(DEMO_EMAIL);
  await page.getByLabel('Password').fill('not-the-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator('.form-error')).toBeVisible();
  await expect(page.getByLabel('Email')).toHaveValue(DEMO_EMAIL);
});

test('a refused sign-up keeps the name and the email', async ({ page }) => {
  await page.goto('/sign-up');
  await page.getByLabel('Name').fill('Ada Again');
  await page.getByLabel('Email').fill(DEMO_EMAIL);
  await page.getByLabel('Password').fill('a-long-enough-password');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.locator('.form-error')).toBeVisible();
  await expect(page.getByLabel('Name')).toHaveValue('Ada Again');
  await expect(page.getByLabel('Email')).toHaveValue(DEMO_EMAIL);
});

test('a refused form title stays in the box', async ({ page }) => {
  await signUpFresh(page, 'title-keeper');
  await page.getByLabel('New form').fill('   ');
  await page.getByRole('button', { name: 'Create and open' }).click();
  await expect(page.locator('.form-error')).toBeVisible();
  await expect(page.getByLabel('New form')).toHaveValue('   ');
});
