import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, symlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { GeneratorFactory } from '@automate-plus/generators';
import { SessionIRSchema } from '@automate-plus/ir-schema';
import { PlaywrightCdpBrowserTransport, WebRecorder } from '@automate-plus/recorder-web';

if (process.env.AUTOMATEPLUS_ONLINE_E2E !== '1') {
  console.log('Blocked: set AUTOMATEPLUS_ONLINE_E2E=1 to run the declared public Web targets.');
  process.exit(2);
}

const playwright = process.env.AUTOMATEPLUS_QA_PLAYWRIGHT;
const playwrightTest = process.env.AUTOMATEPLUS_QA_PLAYWRIGHT_TEST;
const cypress = process.env.AUTOMATEPLUS_QA_CYPRESS;
const puppeteer = process.env.AUTOMATEPLUS_QA_PUPPETEER;
const recordingOnly = process.argv.includes('--recording-only');
const projectsOnly = process.argv.includes('--projects-only');
const selectedTarget = process.argv.find((arg) => arg.startsWith('--target='))?.split('=')[1];
const selectedFramework = process.argv.find((arg) => arg.startsWith('--framework='))?.split('=')[1];
assert.ok(!(recordingOnly && projectsOnly), 'Choose one QA scope');
assert.ok(!selectedTarget || ['saucedemo', 'demoqa', 'orangehrm'].includes(selectedTarget), 'Unknown P0 target');
assert.ok(!selectedFramework || ['playwright', 'cypress', 'puppeteer'].includes(selectedFramework), 'Unknown QA framework');
const channel = process.env.AUTOMATEPLUS_BROWSER_CHANNEL || 'chrome';
const saucePassword = process.env.AUTOMATEPLUS_DEMO_SAUCE_PASSWORD;
const orangePassword = process.env.AUTOMATEPLUS_DEMO_ORANGE_PASSWORD;
if (!playwright || !saucePassword || !orangePassword) {
  console.log('Blocked: supply local Playwright module and the two public demo passwords via environment references.');
  process.exit(2);
}

const evidenceRoot = resolve('.automateplus/evidence/sprint03-web');
await mkdir(evidenceRoot, { recursive: true });
const runFolder = await mkdtemp(join(evidenceRoot, 'live-'));
const { chromium } = await import(pathToFileURL(resolve(playwright)).href);

const sauce = 'https://www.saucedemo.com/';
const demoqa = 'https://demoqa.com/';
const orange = 'https://opensource-demo.orangehrmlive.com/';
const results = [];
const runs = [];
const projectId = randomUUID();
const secret = { kind: 'secret', key: 'WEB_SECRET_PASSWORD' };
const css = (value) => [{ strategy: 'css', value, score: 100 }];
const step = (action, selector, value) => ({
  id: randomUUID(), platform: 'web', action,
  ...(selector && { locators: css(selector) }),
  ...(value !== undefined && (action.startsWith('assert') ? { expectedValue: value } : { value })),
  timestamp: Date.now(), timeoutMs: 10_000,
});
const session = (name, startUrl, steps, viewport) => SessionIRSchema.parse({
  id: randomUUID(), projectId, name, platform: 'web', targetConfig: { startUrl, ...(viewport && { viewport }) },
  steps: steps.map((action, i) => ({ ...action, stepNumber: i + 1 })),
});
const checked = async (page, selector) => {
  await page.locator(selector).waitFor({ state: 'visible' });
  assert.equal(await page.locator(selector).count(), 1);
};
const textIs = async (page, selector, expected) => {
  const locator = page.locator(selector).filter({ hasText: expected });
  await locator.waitFor({ state: 'visible' });
  assert.equal((await locator.textContent()).trim(), expected);
};
const click = (page, selector) => page.locator(selector).click();
const fill = (page, selector, value) => page.locator(selector).fill(value);
const goto = async (page, target) => {
  const response = await page.goto(target, { waitUntil: 'domcontentloaded' });
  if (response && response.status() >= 400) throw new Error('Target HTTP ' + response.status());
};
function safeMessage(error) {
  return String(error).replaceAll(saucePassword, '[redacted]').replaceAll(orangePassword, '[redacted]');
}
async function observed(label, target, exercise, record = false) {
  const tick = performance.now();
  let browser, recorder, page;
  try {
    browser = await chromium.launch({ channel, headless: process.env.AUTOMATEPLUS_HEADED !== '1' });
    const context = await browser.newContext({ serviceWorkers: 'block' });
    page = await context.newPage();
    page.setDefaultTimeout(8000);
    const origin = new URL(target).origin;
    await context.route('**/*', (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    const transcript = [];
    if (record) {
      recorder = new WebRecorder(new PlaywrightCdpBrowserTransport(async () => ({
        chromium: { launch: async () => browser, connectOverCDP: async () => { throw new Error('CDP attach not used'); } },
      })));
      await recorder.start({ targetUrl: target }, (action) => transcript.push(action));
    } else {
      await goto(page, target);
    }
    const assertions = await exercise(page, recorder);
    if (record) {
      await recorder.stop();
      const ir = session(label, target, transcript, page.viewportSize());
      const json = JSON.stringify(ir, null, 2);
      assert.ok(!json.includes(saucePassword), 'Password was present in the transcript');
      assert.ok(ir.steps.some((action) => action.value?.kind === 'secret'));
      assert.ok(ir.steps.some((action) => action.action === 'click' && action.locators?.some((locator) => locator.value === 'finish')));
      assert.equal(ir.steps.filter((action) => action.action === 'fill' && action.locators?.some((locator) => locator.value === 'user-name')).length, 1);
      const reloaded = SessionIRSchema.parse(JSON.parse(json));
      assert.equal(JSON.stringify(reloaded, null, 2), json, 'The validated JSON transcript did not round-trip');
      await writeFile(join(runFolder, 'saucedemo-recording.json'), json);
      results.push({ label, target, assertions, actions: ir.steps.length, artifact: 'saucedemo-recording.json',
        browserVersion: browser.version(), durationMs: Math.round(performance.now() - tick), status: 'Verified' });
      return reloaded;
    }
    results.push({ label, target, assertions, browserVersion: browser.version(), durationMs: Math.round(performance.now() - tick), status: 'Verified' });
  } catch (error) {
    const message = safeMessage(error).slice(0, 1500);
    const status = /net::ERR_|Target HTTP (?:403|429|5\d\d)/u.test(message) ? 'Blocked' : 'Failed';
    results.push({ label, target, status, error: message, durationMs: Math.round(performance.now() - tick) });
  } finally {
    await recorder?.stop().catch(() => undefined);
    await browser?.close().catch(() => undefined);
    await writeFile(join(runFolder, 'observations.json'), JSON.stringify(results, null, 2) + '\n');
  }
}

const ir = !projectsOnly && (!selectedTarget || selectedTarget === 'saucedemo')
  ? await observed('SauceDemo checkout recording', sauce, async (page, recorder) => {
  await page.locator('#user-name').pressSequentially('standard_user');
  await fill(page, '#password', saucePassword);
  await click(page, '#login-button');
  await checked(page, '.inventory_list');
  await page.locator('select.product_sort_container').selectOption('lohi');
  await textIs(page, '.inventory_item:first-child .inventory_item_price', '$7.99');
  await click(page, '#add-to-cart-sauce-labs-backpack');
  await textIs(page, '.shopping_cart_badge', '1');
  await click(page, '#remove-sauce-labs-backpack');
  await page.locator('.shopping_cart_badge').waitFor({ state: 'hidden' });
  await click(page, '#add-to-cart-sauce-labs-backpack');
  await click(page, '.shopping_cart_link');
  await textIs(page, '.cart_item .inventory_item_name', 'Sauce Labs Backpack');
  await click(page, '#checkout');
  await fill(page, '#first-name', 'QA');
  await fill(page, '#last-name', 'Demo');
  await fill(page, '#postal-code', '10001');
  await click(page, '#continue');
  await click(page, '#finish');
  await textIs(page, '.complete-header', 'Thank you for your order!');
  await page.evaluate(() => window.__automatePlusFlushRecording?.());
  recorder.recordAssertion({ type: 'text', expected: 'Thank you for your order!',
    element: { tagName: 'H2', testId: 'complete-header', testIdAttribute: 'data-test' } });
  await click(page, '#react-burger-menu-btn');
  await click(page, '#logout_sidebar_link');
  await checked(page, '#login-button');
  return ['positive login', 'sort by price', 'add/remove product', 'cart', 'dummy checkout', 'confirmation', 'logout'];
}, true) : undefined;

if (!recordingOnly && !projectsOnly && (!selectedTarget || selectedTarget === 'saucedemo')) {

for (const [user, label, message] of [
  ['qa_invalid_user', 'SauceDemo invalid login', 'Username and password do not match any user in this service'],
  ['locked_out_user', 'SauceDemo locked-out user', 'Sorry, this user has been locked out'],
]) {
  await observed(label, sauce, async (page) => {
    await fill(page, '#user-name', user);
    await fill(page, '#password', saucePassword);
    await click(page, '#login-button');
    await page.locator('[data-test="error"]').filter({ hasText: message }).waitFor();
    return ['expected login error'];
  });
}
}

if (!recordingOnly && !projectsOnly && (!selectedTarget || selectedTarget === 'demoqa')) {
await observed('DemoQA supported controls', demoqa, async (page) => {
  await goto(page, demoqa + 'text-box');
  await fill(page, '#userName', 'QA Demo');
  await fill(page, '#userEmail', 'qa@example.com');
  await click(page, '#submit');
  await textIs(page, '#output #name', 'Name:QA Demo');
  await goto(page, demoqa + 'checkbox');
  await click(page, '[aria-label="Select Home"]');
  await page.getByText('home', { exact: true }).last().waitFor();
  await goto(page, demoqa + 'radio-button');
  await click(page, 'label[for="yesRadio"]');
  await textIs(page, '.text-success', 'Yes');
  await goto(page, demoqa + 'select-menu');
  await page.locator('#oldSelectMenu').selectOption('2');
  assert.equal(await page.locator('#oldSelectMenu').inputValue(), '2');
  await goto(page, demoqa + 'dynamic-properties');
  await checked(page, '#enableAfter:enabled');
  await goto(page, demoqa + 'browser-windows');
  const popupPromise = page.waitForEvent('popup');
  await click(page, '#tabButton');
  const popup = await popupPromise;
  await textIs(popup, '#sampleHeading', 'This is a sample page');
  await popup.close();
  await goto(page, demoqa + 'frames');
  await page.frameLocator('#frame1').getByRole('heading', { name: 'This is a sample page' }).waitFor();
  return ['text form', 'checkbox', 'radio', 'select', 'dynamic element', 'new tab', 'iframe'];
});
}

if (!recordingOnly && !projectsOnly && (!selectedTarget || selectedTarget === 'orangehrm')) {
await observed('OrangeHRM dashboard and filtering', orange, async (page) => {
  await fill(page, 'input[name="username"]', 'Admin');
  await fill(page, 'input[name="password"]', orangePassword);
  await click(page, 'button[type="submit"]');
  await textIs(page, '.oxd-topbar-header-breadcrumb h6', 'Dashboard');
  await page.getByRole('link', { name: 'PIM', exact: true }).click();
  const id = page.locator('.oxd-input-group').filter({ has: page.getByText('Employee Id', { exact: true }) }).locator('input');
  await id.fill('00000000');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.getByText('No Records Found', { exact: true }).first().waitFor();
  await click(page, '.oxd-userdropdown-tab');
  await page.getByRole('menuitem', { name: 'Logout' }).click();
  await checked(page, 'input[name="username"]');
  return ['positive login', 'dashboard', 'employee ID search', 'filtered empty table', 'logout'];
});
await observed('OrangeHRM invalid login', orange, async (page) => {
  await fill(page, 'input[name="username"]', 'qa_invalid_user');
  await fill(page, 'input[name="password"]', 'invalid-demo-only');
  await click(page, 'button[type="submit"]');
  await page.getByText('Invalid credentials', { exact: true }).waitFor();
  return ['expected login error'];
});
}

const desktopViewport = { width: 1280, height: 800 };
const canonicalFlows = [
  session('SauceDemo login', sauce, [
    step('fill', '#user-name', 'standard_user'), step('fill', '#password', secret),
    step('click', '#login-button'), step('assertVisible', '.inventory_list'),
  ], desktopViewport),
  session('DemoQA form', demoqa + 'text-box', [
    step('fill', '#userName', 'QA Demo'), step('fill', '#userEmail', 'qa@example.com'),
    step('click', '#submit'), step('assertText', '#output #name', 'Name:QA Demo'),
  ], desktopViewport),
  session('OrangeHRM dashboard', orange, [
    step('fill', 'input[name="username"]', 'Admin'), step('fill', 'input[name="password"]', secret),
    step('click', 'button[type="submit"]'), step('assertText', '.oxd-topbar-header-breadcrumb h6', 'Dashboard'),
  ], desktopViewport),
];

const projectDigest = (project) => createHash('sha256').update(JSON.stringify(project.files)).digest('hex');
async function exerciseProject(ir, framework, language, label, available, args, repetitions = 1, expectedFailure = false) {
  const generator = GeneratorFactory.getGenerator(framework, language);
  const project = await generator.generateFullProject(ir);
  const dir = join(runFolder, label);
  for (const file of project.files) {
    const destination = join(dir, file.relativePath);
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, file.content);
  }
  const result = { label, framework, language, sessionId: ir.id, sourceSha256: projectDigest(project), generated: true, executions: [] };
  runs.push(result);
  if (!available) {
    result.status = 'Blocked';
    result.reason = 'Local runtime not supplied for this combination.';
    return;
  }
  let command = 'python';
  let modules;
  if (framework === 'cypress' || (framework === 'playwright' && language !== 'python')) {
    command = process.execPath;
    modules = resolve(dirname(framework === 'cypress' ? cypress : playwrightTest), '..', '..');
    await symlink(modules, join(dir, 'node_modules'), 'junction');
  }
  if (framework === 'puppeteer') {
    command = process.execPath;
    await mkdir(join(dir, 'node_modules', '@types'), { recursive: true });
    await symlink(resolve(puppeteer), join(dir, 'node_modules', 'puppeteer-core'), 'junction');
    await symlink(resolve('node_modules/@types/node'), join(dir, 'node_modules', '@types', 'node'), 'junction');
    if (language === 'typescript') {
      const compiler = [resolve('node_modules/typescript/bin/tsc'), '-p', 'tsconfig.json'];
      const tick = performance.now();
      const build = spawnSync(command, compiler, { cwd: dir, encoding: 'utf8', timeout: 30_000, windowsHide: true });
      const compileLog = label + '/compile.log';
      await writeFile(join(runFolder, compileLog), safeMessage((build.stdout ?? '') + (build.stderr ?? '') + (build.error ?? '')));
      result.compile = { command: [command, ...compiler], exitCode: build.status, durationMs: Math.round(performance.now() - tick), log: compileLog };
      if (build.status !== 0) {
        result.status = 'Failed';
        return;
      }
    }
  }
  const env = { ...process.env, AUTOMATEPLUS_BROWSER_CHANNEL: channel, CYPRESS_CRASH_REPORTS: '0',
    WEB_SECRET_PASSWORD: ir.targetConfig.startUrl.startsWith(orange) ? orangePassword : saucePassword };
  env.CYPRESS_WEB_SECRET_PASSWORD = env.WEB_SECRET_PASSWORD;
  for (let index = 1; index <= repetitions; index++) {
    const argv = args(project, index);
    const tick = performance.now();
    const execution = spawnSync(command, argv, { cwd: dir, env, encoding: 'utf8', timeout: 95_000, maxBuffer: 1024 * 1024, windowsHide: true });
    const output = safeMessage((execution.stdout ?? '') + (execution.stderr ?? '') + (execution.error ?? ''));
    const log = 'execution-' + index + '.log';
    await writeFile(join(dir, log), output + '\n');
    const assertionVerified = expectedFailure
      ? execution.status === 1 && /Intentional mismatched expectation/u.test(output) && /AssertionError|to_have_text/u.test(output)
      : execution.status === 0 && /1 (?:passed|scenario passed)|Passing:\s+1|# pass 1/u.test(output);
    result.executions.push({
      command: [command, ...argv], durationMs: Math.round(performance.now() - tick),
      exitCode: execution.status, log: label + '/' + log, assertionVerified,
      status: assertionVerified ? 'Verified' : 'Failed',
    });
  }
  result.status = result.executions.every((execution) => execution.assertionVerified) ? 'Verified' : 'Failed';
}

for (const [index, flow] of (recordingOnly ? [] : canonicalFlows).entries()) {
  const label = ['saucedemo', 'demoqa', 'orangehrm'][index];
  if (selectedTarget && label !== selectedTarget) continue;
  if (!selectedFramework || selectedFramework === 'playwright') {
    await exerciseProject(flow, 'playwright', 'python', label + '-pytest', true,
      (project, attempt) => ['-m', 'pytest', '-q', project.entrypoint, '--junitxml=junit-' + attempt + '.xml'], 3);
    for (const language of ['javascript', 'typescript']) {
      await exerciseProject(flow, 'playwright', language, label + '-playwright-' + language, Boolean(playwrightTest),
        (project) => [resolve(playwrightTest), 'test', project.entrypoint]);
    }
  }
  if (!selectedFramework || selectedFramework === 'cypress') {
    for (const language of ['javascript', 'typescript']) {
      await exerciseProject(flow, 'cypress', language, label + '-cypress-' + language, Boolean(cypress),
        (project) => [resolve(cypress), 'run', '--browser', 'electron', '--spec', project.entrypoint, '--reporter', 'junit', '--reporter-options', 'mochaFile=junit.xml']);
    }
  }
  if (!selectedFramework || selectedFramework === 'puppeteer') {
    for (const language of ['javascript', 'typescript']) {
      await exerciseProject(flow, 'puppeteer', language, label + '-puppeteer-' + language,
        Boolean(puppeteer && process.env.AUTOMATEPLUS_BROWSER_EXECUTABLE),
        (project) => ['--test', '--test-reporter=tap', language === 'typescript' ? 'dist/' + project.entrypoint.replace(/\.ts$/u, '.js') : project.entrypoint]);
    }
  }
  if (!selectedFramework) {
    for (const { framework, language, platforms } of GeneratorFactory.getSupportedCombinations()) {
      if (!platforms.includes('web') || (framework !== 'selenium' && framework !== 'robot' && language !== 'java')) continue;
      await exerciseProject(flow, framework, language, label + '-' + framework + '-' + language, false);
    }
  }
}

if (ir) {
  const bddFlow = session('SauceDemo recorded checkout', sauce, ir.steps.filter((action, index) =>
    action.action !== 'hover' && (action.action !== 'navigate' || index === 0)));
  await exerciseProject(bddFlow, 'playwright', 'python', 'recorded-checkout-bdd', true,
    (_project, attempt) => ['-m', 'behave', '--junit', '--junit-directory', 'bdd-results-' + attempt], 3);
}
if ((!selectedFramework || selectedFramework === 'playwright') && (!selectedTarget || selectedTarget === 'saucedemo')) {
  const broken = session('SauceDemo intentional assertion failure', sauce, canonicalFlows[0].steps.map((action) =>
    action.action === 'assertVisible' ? { ...action, action: 'assertText', expectedValue: 'Intentional mismatched expectation' } : action));
  await exerciseProject(broken, 'playwright', 'python', 'saucedemo-negative-bdd', true,
    () => ['-m', 'behave', '--junit', '--junit-directory', 'bdd-results'], 1, true);
}

const versions = {};
for (const [name, path, parent] of [['playwright', playwright, 0], ['playwrightTest', playwrightTest, 0], ['cypress', cypress, 1]]) {
  if (path) versions[name] = JSON.parse(await readFile(resolve(dirname(path), ...Array(parent).fill('..'), 'package.json'), 'utf8')).version;
}
if (puppeteer) versions.puppeteer = JSON.parse(await readFile(join(puppeteer, 'package.json'), 'utf8')).version;
const report = { scope: { recordingOnly, projectsOnly, selectedTarget, selectedFramework }, versions, channel, results, runs };
await writeFile(join(runFolder, 'results.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ report: join(runFolder, 'results.json'), ...report }, null, 2));
process.exitCode = [...results, ...runs].some(({ status }) => status === 'Failed') ? 1
  : [...results, ...runs].some(({ status }) => status === 'Blocked') ? 2 : 0;
