import { expect, test } from "@playwright/test";
import {
  alertCards,
  openAlertsSettings,
  openApp,
  selectSettingOption,
  settingRow,
  settingSelectButton,
  waitForSettingsSave,
} from "./support/app";
import {
  E2E_PROJECTS,
  STUB_PROVIDER_LABEL,
  startIsolatedDaemon,
  type IsolatedDaemon,
} from "./support/daemon";

let daemon: IsolatedDaemon;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  daemon = await startIsolatedDaemon();
});

test.afterAll(async () => {
  if (daemon) await daemon.stop();
});

test("opens Better alerts settings, renders all tabs, and handles sample test actions on web", async ({
  page,
}) => {
  const session = await openApp(page, daemon.baseUrl);
  await openAlertsSettings(page);

  for (const tabName of ["General", "Events", "Providers", "Projects"]) {
    await expect(page.getByRole("tab", { name: tabName, exact: true })).toBeVisible();
  }

  // Test in-app alert shows a real card inside the app.
  const testInAppRow = settingRow(page, "Test in-app alert");
  await testInAppRow.getByText("Test", { exact: true }).click();
  await expect(page.getByText("Shown.", { exact: true })).toBeVisible();
  await expect(alertCards(page).first()).toBeVisible();

  // Test floating alert on web reports desktop-only guidance cleanly without crashing.
  const testFloatingRow = settingRow(page, "Test floating alert");
  await testFloatingRow.getByText("Test", { exact: true }).click();
  await expect(page.getByText("Floating cards need Paseo Desktop on Windows or macOS.", { exact: true })).toBeVisible();

  // Switching through every tab renders its section cleanly.
  await page.getByRole("tab", { name: "Events", exact: true }).click();
  await expect(page.getByText("Agent errored", { exact: true })).toBeVisible();
  await expect(page.getByText("Terminal finished", { exact: true })).toBeVisible();

  await page.getByRole("tab", { name: "Providers", exact: true }).click();
  await expect(settingSelectButton(page, STUB_PROVIDER_LABEL)).toBeVisible();

  await page.getByRole("tab", { name: "Projects", exact: true }).click();
  await expect(settingSelectButton(page, E2E_PROJECTS.alpha)).toBeVisible();
  await expect(settingSelectButton(page, E2E_PROJECTS.beta)).toBeVisible();

  // Also reachable via Settings -> Plugins -> Better alerts.
  await page.getByRole("button", { name: "Back to plugins", exact: true }).click();
  await page.getByText("Better alerts", { exact: true }).first().click();
  await expect(page.getByRole("tab", { name: "General", exact: true })).toBeVisible();

  expect(session.pageErrors).toEqual([]);
});

test("persists General font setting and Events custom sound validation across reload", async ({
  page,
}) => {
  const session = await openApp(page, daemon.baseUrl);
  await openAlertsSettings(page);

  // Save a custom card font and verify it persists across reload.
  const fontInput = page.getByPlaceholder("Follow Paseo");
  await expect(fontInput).toBeVisible();
  await fontInput.fill("Inter, Segoe UI");
  await settingRow(page, "Use this font").getByText("Save", { exact: true }).click();
  await waitForSettingsSave(page);

  // Switch to Events tab and verify invalid relative sound path reports an error,
  // then save the valid fixture WAV path and verify persistence.
  await page.getByRole("tab", { name: "Events", exact: true }).click();
  const soundInputs = page.getByPlaceholder("Built-in chime");
  const errorSoundInput = soundInputs.nth(1);
  await expect(errorSoundInput).toBeVisible();

  await errorSoundInput.fill("relative-sound.wav");
  await page.getByText("Test sound", { exact: true }).nth(3).click();
  await expect(page.getByText(/the path must be absolute/i)).toBeVisible();

  await errorSoundInput.fill(daemon.beepWavPath);
  await page.getByText("Save", { exact: true }).nth(1).click();
  await waitForSettingsSave(page);

  const reloadSession = await openApp(page, daemon.baseUrl);
  await openAlertsSettings(page);
  await expect(page.getByPlaceholder("Follow Paseo")).toHaveValue("Inter, Segoe UI");

  await page.getByRole("tab", { name: "Events", exact: true }).click();
  await expect(page.getByPlaceholder("Built-in chime").nth(1)).toHaveValue(daemon.beepWavPath);

  // Restore clean defaults for subsequent tests.
  await page.getByPlaceholder("Built-in chime").nth(1).fill("");
  await page.getByText("Save", { exact: true }).nth(1).click();
  await page.getByRole("tab", { name: "General", exact: true }).click();
  await page.getByPlaceholder("Follow Paseo").fill("");
  await settingRow(page, "Use this font").getByText("Save", { exact: true }).click();
  await waitForSettingsSave(page);

  expect([...session.pageErrors, ...reloadSession.pageErrors]).toEqual([]);
});

test("persists Provider and Project rules across reload", async ({ page }) => {
  const session = await openApp(page, daemon.baseUrl);
  await openAlertsSettings(page);

  // Set E2E Stub provider rule to "Cards only, no sound".
  await page.getByRole("tab", { name: "Providers", exact: true }).click();
  await selectSettingOption(page, STUB_PROVIDER_LABEL, "Cards only, no sound");
  await waitForSettingsSave(page);

  // Set alpha-app project rule to "No alerts".
  await page.getByRole("tab", { name: "Projects", exact: true }).click();
  await selectSettingOption(page, E2E_PROJECTS.alpha, "No alerts");
  await waitForSettingsSave(page);

  const reloadSession = await openApp(page, daemon.baseUrl);
  await openAlertsSettings(page);

  await page.getByRole("tab", { name: "Providers", exact: true }).click();
  await expect(settingSelectButton(page, STUB_PROVIDER_LABEL)).toHaveAccessibleName(
    `${STUB_PROVIDER_LABEL}: Cards only, no sound`,
  );

  await page.getByRole("tab", { name: "Projects", exact: true }).click();
  await expect(settingSelectButton(page, E2E_PROJECTS.alpha)).toHaveAccessibleName(
    `${E2E_PROJECTS.alpha}: No alerts`,
  );

  // Restore both rules back to "Use defaults".
  await selectSettingOption(page, E2E_PROJECTS.alpha, "Use defaults");
  await page.getByRole("tab", { name: "Providers", exact: true }).click();
  await selectSettingOption(page, STUB_PROVIDER_LABEL, "Use defaults");
  await waitForSettingsSave(page);

  expect([...session.pageErrors, ...reloadSession.pageErrors]).toEqual([]);
});
