import { ActionIR, isAssertionAction, isSecretRef, LocatorCandidate, SecretRef, SessionIR } from '@automate-plus/ir-schema';
import { GeneratedFile, GeneratorOptions } from '@automate-plus/contracts';
import { BaseCodeGenerator } from '../base.generator.js';

export class PlaywrightPythonGenerator extends BaseCodeGenerator {
  public readonly framework = 'playwright';
  public readonly language = 'python';
  public readonly supportedPlatforms = ['web'] as const;

  public generateHeader(session: SessionIR, _options?: GeneratorOptions): string {
    const fnName = session.name.toLowerCase().replace(/[^a-z0-9]+/g, '_');
    return [
      `import os`,
      `from pathlib import Path`,
      `from playwright.sync_api import Page, expect`,
      ``,
      `def test_${fnName}(page: Page):`,
      `    Path("screenshots").mkdir(parents=True, exist_ok=True)`,
      session.targetConfig.startUrl && !this.hasExplicitNavigate(session)
        ? `    page.goto(${JSON.stringify(session.targetConfig.startUrl)})`
        : '',
    ]
      .filter((l) => l !== '')
      .join('\n');
  }

  public generateStep(action: ActionIR, _session: SessionIR, _options?: GeneratorOptions): string {
    const loc = this.getPrimaryLocator(action);
    const locatorCode = loc ? this.formatPythonLocator(loc) : '';
    const val = this.getPythonValue(action.value);
    const expected = this.getPythonValue(this.getAssertionExpected(action));
    if (['assertText', 'assertValue', 'assertUrl'].includes(action.action)) this.requireAssertionOperator(action, ['equals']);

    switch (action.action) {
      case 'navigate':
        return `    page.goto(${val})`;

      case 'click':
        if (action.description === 'browserEvent:check' || action.description === 'browserEvent:checkbox') {
          return `    ${locatorCode}.set_checked(${action.value === 'unchecked' ? 'False' : 'True'})`;
        }
        return `    ${locatorCode}.click()`;

      case 'doubleClick':
        return `    ${locatorCode}.dblclick()`;

      case 'rightClick':
        return `    ${locatorCode}.click(button="right")`;

      case 'hover':
        return `    ${locatorCode}.hover()`;

      case 'fill':
        if (action.description === 'browserEvent:select') return `    ${locatorCode}.select_option(${val})`;
        return `    ${locatorCode}.fill(${val})`;

      case 'clear':
        return `    ${locatorCode}.clear()`;

      case 'pressKey':
        return `    page.keyboard.press(${JSON.stringify(this.getWebKeyValue(action.value))})`;

      case 'dragAndDrop': {
        const targetLoc = this.requireDragTarget(action);
        const targetCode = this.formatPythonLocator(targetLoc);
        return `    ${locatorCode}.drag_to(${targetCode})`;
      }

      case 'scroll':
        return `    page.mouse.wheel(${action.scrollOffset?.deltaX ?? 0}, ${action.scrollOffset?.deltaY ?? 0})`;

      case 'waitFor':
        return `    ${locatorCode}.wait_for(state="visible")`;

      case 'sleep':
        return `    page.wait_for_timeout(${action.timeoutMs ?? 1000})`;

      case 'takeScreenshot':
        return `    page.screenshot(path=str(Path("screenshots") / Path(${action.value ? val : '"screenshot.png"'}).name))`;

      case 'assertVisible':
        return `    expect(${locatorCode}).to_be_visible()`;

      case 'assertHidden':
        return `    expect(${locatorCode}).to_be_hidden()`;

      case 'assertText':
        return `    expect(${locatorCode}).to_have_text(${expected})`;

      case 'assertValue':
        return `    expect(${locatorCode}).to_have_value(${expected})`;

      case 'assertUrl':
        return `    expect(page).to_have_url(${expected})`;

      default:
        return this.unsupportedAction(action);
    }
  }

  public generateFooter(_session: SessionIR, _options?: GeneratorOptions): string {
    return '';
  }

  protected override generateSupportFiles(session: SessionIR, entrypoint: string): GeneratedFile[] {
    const files = super.generateSupportFiles(session, entrypoint);
    const openTarget = session.targetConfig.startUrl && !this.hasExplicitNavigate(session)
      ? '    page.goto(' + JSON.stringify(session.targetConfig.startUrl) + ')'
      : '';
    const setupStep = openTarget ? 'I open the saved target' : 'a fresh browser page';
    const steps = session.steps.map((action) => ({
      keyword: isAssertionAction(action.action) ? 'Then' : 'When',
      text: 'action ' + action.id + ' ' + action.action,
      code: this.generateStep(action, session),
    }));
    return [
      ...files,
      {
        relativePath: 'automateplus_browser.py',
        language: 'python',
        content: [
          'import os',
          'from contextlib import contextmanager',
          'from playwright.sync_api import sync_playwright',
          '',
          '@contextmanager',
          'def browser_page():',
          '    options = {"headless": os.getenv("AUTOMATEPLUS_HEADED") != "1"}',
          '    channel = os.getenv("AUTOMATEPLUS_BROWSER_CHANNEL")',
          '    if channel:',
          '        options["channel"] = channel',
          '    with sync_playwright() as playwright:',
          '        browser = playwright.chromium.launch(**options)',
          '        try:',
          '            yield browser.new_page()',
          '        finally:',
          '            browser.close()',
          '',
        ].join('\n'),
      },
      {
        relativePath: 'conftest.py',
        language: 'python',
        content: 'import pytest\nfrom automateplus_browser import browser_page\n\n@pytest.fixture\ndef page():\n    with browser_page() as page:\n        yield page\n',
      },
      {
        relativePath: 'features/session.feature',
        language: 'gherkin',
        content: [
          '@automateplus @web',
          'Feature: ' + session.name.replace(/\s+/gu, ' ').trim(),
          '',
          '  Scenario: Recorded session',
          '    Given ' + setupStep,
          ...steps.map(({ keyword, text }) => '    ' + keyword + ' ' + text),
          '',
        ].join('\n'),
      },
      {
        relativePath: 'features/environment.py',
        language: 'python',
        content: [
          'from pathlib import Path',
          'from automateplus_browser import browser_page',
          '',
          'def before_scenario(context, scenario):',
          '    Path("screenshots").mkdir(parents=True, exist_ok=True)',
          '    managed_page = browser_page()',
          '    context.page = managed_page.__enter__()',
          '    context.add_cleanup(managed_page.__exit__, None, None, None)',
          '',
        ].join('\n'),
      },
      {
        relativePath: 'features/steps/session_steps.py',
        language: 'python',
        content: [
          'import os',
          'from pathlib import Path',
          'from behave import given, when, then',
          'from playwright.sync_api import expect',
          '',
          '@given(' + JSON.stringify(setupStep) + ')',
          'def setup_page(context):',
          ...(openTarget ? ['    page = context.page', openTarget] : [
            '    if context.page.is_closed():',
            '        raise RuntimeError("The scenario browser page is closed")',
          ]),
          ...steps.flatMap(({ keyword, text, code }, index) => [
            '',
            '@' + keyword.toLowerCase() + '(' + JSON.stringify(text) + ')',
            'def action_' + (index + 1) + '(context):',
            '    page = context.page',
            code,
          ]),
          '',
        ].join('\n'),
      },
    ];
  }

  protected override getPythonValue(value?: string | number | boolean | null | SecretRef): string {
    return isSecretRef(value) ? 'os.environ[' + JSON.stringify(value.key) + ']' : super.getPythonValue(value);
  }

  private formatPythonLocator(loc: LocatorCandidate): string {
    switch (loc.strategy) {
      case 'testId':
        return `page.get_by_test_id(${JSON.stringify(loc.value)})`;
      case 'role':
        return loc.name
          ? `page.get_by_role(${JSON.stringify(loc.role ?? 'button')}, name=${JSON.stringify(loc.name)})`
          : `page.get_by_role(${JSON.stringify(loc.role ?? 'button')})`;
      case 'label':
        return `page.get_by_label(${JSON.stringify(loc.value)})`;
      case 'accessibilityId':
        return `page.locator(${JSON.stringify(`[aria-label="${loc.value}"]`)})`;
      case 'resourceId':
        return `page.locator(${JSON.stringify(`[id="${loc.value}"]`)})`;
      case 'name':
        return `page.locator(${JSON.stringify(`[name="${loc.value}"]`)})`;
      case 'text':
        return `page.get_by_text(${JSON.stringify(loc.value)})`;
      case 'xpath':
        return `page.locator(${JSON.stringify(`xpath=${loc.value}`)})`;
      case 'css':
        return `page.locator(${JSON.stringify(loc.value)})`;
      case 'id':
        return `page.locator(${JSON.stringify(`#${loc.value}`)})`;
      default:
        return this.unsupportedLocator(loc);
    }
  }
}
