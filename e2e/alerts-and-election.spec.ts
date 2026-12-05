import { expect, test, type Page } from "@playwright/test";
import {
  alertCards,
  openAlertsSettings,
  openApp,
  runCommandCenterAction,
  selectSettingOption,
  waitForSettingsSave,
} from "./support/app";
import { E2E_PROJECTS, startIsolatedDaemon, type IsolatedDaemon } from "./support/daemon";

let daemon: IsolatedDaemon;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  daemon = await startIsolatedDaemon();
});

test.afterAll(async () => {
  if (daemon) await daemon.stop();
});

async function totalCardCount(pages: readonly Page[]): Promise<number> {
  const counts = await Promise.all(pages.map((page) => alertCards(page).count()));
  return counts.reduce((sum, count) => sum + count, 0);
}

test("elects exactly one window across two browser sessions and navigates to the agent on click", async ({
  browser,
}) => {
  const contextA = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const contextB = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  try {
    const pageA = await contextA.newPage();
    const pageB = await contextB.newPage();
    const sessionA = await openApp(pageA, daemon.baseUrl);
    const sessionB = await openApp(pageB, daemon.baseUrl);

    // Wait for both windows to register presence with the daemon election.
    await pageA.waitForTimeout(3_000);

    const beforeA = await alertCards(pageA).count();
    const beforeB = await alertCards(pageB).count();

    await daemon.triggerStubAgent("error: election-check");

    await expect
      .poll(async () => (await totalCardCount([pageA, pageB])) - (beforeA + beforeB), {
        timeout: 15_000,
      })
      .toBe(1);

    // Wait briefly to confirm the second window does not also render a duplicate card.
    await pageA.waitForTimeout(1_500);
    const afterA = await alertCards(pageA).count();
    const afterB = await alertCards(pageB).count();
    expect(afterA - beforeA + (afterB - beforeB)).toBe(1);

    const winner = afterA > beforeA ? pageA : pageB;
    const card = alertCards(winner).last();
    const beforeUrl = winner.url();
    await card.click();

    await expect.poll(() => winner.url(), { timeout: 15_000 }).not.toBe(beforeUrl);
    expect(winner.url()).toMatch(/\/h\//);

    const pluginConsoleErrors = [...sessionA.consoleErrors, ...sessionB.consoleErrors].filter((msg) =>
      /alert|plugin/i.test(msg),
    );
    expect([...sessionA.pageErrors, ...sessionB.pageErrors]).toEqual([]);
    expect(pluginConsoleErrors).toEqual([]);
  } finally {
    await contextA.close();
    await contextB.close();
  }
});

test("mutes and unmutes alerts via Command Center and suppresses cards while muted", async ({
  page,
}) => {
  const session = await openApp(page, daemon.baseUrl);
  await page.waitForTimeout(2_000);

  await runCommandCenterAction(page, "Toggle mute alerts");
  await expect(page.getByText("Alerts muted.", { exact: true }).first()).toBeVisible();

  const beforeMuted = await alertCards(page).count();
  await daemon.triggerStubAgent("error: should-be-muted");
  await page.waitForTimeout(2_500);
  expect(await alertCards(page).count()).toBe(beforeMuted);

  await runCommandCenterAction(page, "Toggle mute alerts");
  await expect(page.getByText("Alerts unmuted.", { exact: true }).first()).toBeVisible();

  const beforeUnmuted = await alertCards(page).count();
  await daemon.triggerStubAgent("error: after-unmute");
  await expect.poll(() => alertCards(page).count(), { timeout: 15_000 }).toBeGreaterThan(beforeUnmuted);

  // Command Center Test floating alert on web surfaces guidance toast rather than crashing.
  await runCommandCenterAction(page, "Test floating alert");
  await expect(page.getByText("Floating cards need Paseo Desktop on Windows or macOS.", { exact: true }).first()).toBeVisible();

  expect(session.pageErrors).toEqual([]);
});

test("enforces Project No alerts rule for alpha-app while still alerting for beta-lib", async ({
  page,
}) => {
  const session = await openApp(page, daemon.baseUrl);
  await openAlertsSettings(page);

  await page.getByRole("tab", { name: "Projects", exact: true }).click();
  await selectSettingOption(page, E2E_PROJECTS.alpha, "No alerts");
  await waitForSettingsSave(page);

  try {
    const beforeAlpha = await alertCards(page).count();
    await daemon.triggerStubAgent("error: muted-by-project-rule", { cwd: daemon.alphaProjectDir });
    await page.waitForTimeout(2_500);
    expect(await alertCards(page).count()).toBe(beforeAlpha);

    const beforeBeta = await alertCards(page).count();
    await daemon.triggerStubAgent("error: allowed-in-beta", { cwd: daemon.betaProjectDir });
    await expect.poll(() => alertCards(page).count(), { timeout: 15_000 }).toBeGreaterThan(beforeBeta);
  } finally {
    await selectSettingOption(page, E2E_PROJECTS.alpha, "Use defaults");
    await waitForSettingsSave(page);
  }

  expect(session.pageErrors).toEqual([]);
});
