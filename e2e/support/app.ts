import { expect, type Locator, type Page } from "@playwright/test";
import { E2E_PROJECTS } from "./daemon";

const ONBOARDING_TIMEOUT_MS = 10_000;
const SIDEBAR_TIMEOUT_MS = 45_000;

export interface AppSession {
  readonly pageErrors: string[];
  readonly consoleErrors: string[];
}

export function alertCards(page: Page): Locator {
  return page.locator('[role="region"][aria-label="Alerts"] [role="status"]');
}

export function alertsSidebarRow(page: Page): Locator {
  return page.getByRole("button", { name: "Alerts", exact: true }).first();
}

export async function openApp(page: Page, baseUrl: string): Promise<AppSession> {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  page.on("pageerror", (error) => {
    pageErrors.push(error.message);
  });
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });

  await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
  await dismissOnboardingIfShown(page);
  await approveQueuedPlugins(page);
  await dismissLeftoverOverlay(page);
  await waitForAlertsSidebar(page);
  return { pageErrors, consoleErrors };
}

export async function openAlertsSettings(page: Page): Promise<void> {
  await alertsSidebarRow(page).click();
  await expect(page.getByText("Test in-app alert", { exact: true }).first()).toBeVisible({ timeout: 20_000 });
}

export async function ensureHostRoute(page: Page): Promise<void> {
  if (/\/h\//.test(page.url())) return;
  const workspaceButton = page.getByRole("button", { name: E2E_PROJECTS.beta, exact: true }).first();
  await expect(workspaceButton).toBeVisible({ timeout: 15_000 });
  await workspaceButton.click();
  await expect(page).toHaveURL(/\/h\//, { timeout: 15_000 });
}

export async function runCommandCenterAction(page: Page, title: string): Promise<void> {
  await ensureHostRoute(page);
  await page.bringToFront();
  const shortcut = process.platform === "darwin" ? "Meta+k" : "Control+k";
  await page.keyboard.press(shortcut);
  const search = page.getByPlaceholder(/Search workspaces/);
  await expect(search).toBeVisible({ timeout: 10_000 });
  await search.fill(title);
  const item = page.getByText(title, { exact: true }).first();
  await expect(item).toBeVisible({ timeout: 10_000 });
  await item.click();
}

export async function waitForSettingsSave(page: Page): Promise<void> {
  await page.waitForTimeout(400);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function settingSelectButton(page: Page, label: string): Locator {
  return page.getByRole("button", { name: new RegExp(`^${escapeRegExp(label)}:`) }).first();
}

export function settingRow(page: Page, label: string): Locator {
  return page
    .getByText(label, { exact: true })
    .first()
    .locator("xpath=ancestor::div[.//input or .//button or .//*[@role='switch'] or .//*[@role='combobox'] or .//select][1]");
}

export async function selectSettingOption(page: Page, label: string, optionLabel: string): Promise<void> {
  const button = settingSelectButton(page, label);
  await expect(button).toBeVisible({ timeout: 15_000 });
  await button.click();
  const option = page.getByText(optionLabel, { exact: true }).last();
  await expect(option).toBeVisible({ timeout: 10_000 });
  await option.click();
  await expect(button).toHaveAccessibleName(`${label}: ${optionLabel}`, { timeout: 10_000 });
}

async function dismissOnboardingIfShown(page: Page): Promise<void> {
  const skip = page.getByText("Skip setup", { exact: true });
  const shown = await skip.waitFor({ timeout: ONBOARDING_TIMEOUT_MS }).then(
    () => true,
    () => false,
  );
  if (!shown) return;
  const dark = page.getByText("Dark", { exact: true }).first();
  if (await dark.isVisible().catch(() => false)) {
    await dark.click();
  }
  await skip.click();
}

function approvalAllowButton(page: Page): Locator {
  return page.getByTestId("plugin-execution-approval-allow");
}

async function approveQueuedPlugins(page: Page): Promise<boolean> {
  const allow = approvalAllowButton(page);
  let approvedAny = false;
  for (let i = 0; i < 16; i += 1) {
    if (!(await allow.isVisible().catch(() => false))) break;
    const before = await page
      .evaluate(() => ({
        plugin: document.querySelector('[data-testid="plugin-execution-approval-plugin"]')?.textContent ?? null,
        progress: document.querySelector('[data-testid="plugin-execution-approval-progress"]')?.textContent ?? null,
      }))
      .catch(() => null);
    await allow.click();
    approvedAny = true;
    await page
      .waitForFunction(
        (previous) => {
          const btn = document.querySelector('[data-testid="plugin-execution-approval-allow"]');
          if (!btn) return true;
          const plugin = document.querySelector('[data-testid="plugin-execution-approval-plugin"]')?.textContent ?? null;
          const progress = document.querySelector('[data-testid="plugin-execution-approval-progress"]')?.textContent ?? null;
          return !previous || plugin !== previous.plugin || progress !== previous.progress;
        },
        before,
        { timeout: 5_000 },
      )
      .catch(() => {});
  }
  return approvedAny;
}

async function waitForAlertsSidebar(page: Page): Promise<void> {
  const alerts = alertsSidebarRow(page);
  const allow = approvalAllowButton(page);
  const readyOrApproval = alerts.or(allow).first();
  const deadline = Date.now() + SIDEBAR_TIMEOUT_MS;

  while (Date.now() < deadline) {
    if (await approveQueuedPlugins(page)) continue;
    if (await alerts.isVisible().catch(() => false)) return;
    const remaining = Math.max(1, deadline - Date.now());
    const found = await readyOrApproval.waitFor({ state: "visible", timeout: remaining }).then(
      () => true,
      () => false,
    );
    if (!found) break;
  }

  await expect(alerts).toBeVisible({ timeout: 1 });
}

async function dismissLeftoverOverlay(page: Page): Promise<void> {
  if (await approvalAllowButton(page).isVisible().catch(() => false)) return;
  const dismiss = page.locator('#overlay-root [aria-label="Dismiss"]');
  if ((await dismiss.count()) > 0) {
    await page.keyboard.press("Escape");
  }
}
