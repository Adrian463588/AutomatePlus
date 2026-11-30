import { ActionIR, isSecretRef, LocatorCandidate, SessionIR } from '@automate-plus/ir-schema';
import { GeneratorOptions } from '@automate-plus/contracts';
import { BaseCodeGenerator } from '../base.generator.js';

export class RobotFrameworkGenerator extends BaseCodeGenerator {
  public readonly framework = 'robot';
  public readonly language = 'robot';
  public readonly supportedPlatforms = ['web'] as const;

  public generateHeader(session: SessionIR, _options?: GeneratorOptions): string {
    const startUrl = !this.hasExplicitNavigate(session) && session.targetConfig.startUrl
      ? session.targetConfig.startUrl
      : 'about:blank';
    return [
      `*** Settings ***`,
      `Documentation    Auto-generated test suite for ${session.name}`,
      `Library          SeleniumLibrary`,
      `Library          OperatingSystem`,
      `Suite Setup      Create Directory    screenshots`,
      `Test Setup       Open Verified Browser    ${this.getRobotValue(startUrl)}`,
      `Test Teardown    Close All Browsers`,
      ``,
      `*** Test Cases ***`,
      `${session.name || 'Execute Session'}`,
      `    [Documentation]    Execute recorded web steps`,
    ].join('\n');
  }

  public generateStep(action: ActionIR, _session: SessionIR, _options?: GeneratorOptions): string {
    const loc = this.getPrimaryLocator(action);
    const locatorCode = loc ? this.formatRobotLocator(loc) : '';
    const rawVal = this.getRobotValue(action.value);
    const expected = this.getRobotValue(this.getAssertionExpected(action));
    if (['assertText', 'assertValue', 'assertUrl'].includes(action.action)) this.requireAssertionOperator(action, ['equals']);

    switch (action.action) {
      case 'navigate':
        return `    Go To    ${rawVal}`;

      case 'click':
        return `    Wait Until Element Is Visible    ${locatorCode}    ${action.timeoutMs / 1000}s\n    Click Element    ${locatorCode}`;

      case 'doubleClick':
        return `    Double Click Element    ${locatorCode}`;

      case 'rightClick':
        return `    Open Context Menu    ${locatorCode}`;

      case 'hover':
        return `    Mouse Over    ${locatorCode}`;

      case 'fill':
        return `    Wait Until Element Is Visible    ${locatorCode}    ${action.timeoutMs / 1000}s\n    ${isSecretRef(action.value) ? 'Input Password' : 'Input Text'}    ${locatorCode}    ${rawVal}`;

      case 'clear':
        return `    Clear Element Text    ${locatorCode}`;

      case 'pressKey':
        return `    Press Keys    ${locatorCode || 'None'}    ${this.getSeleniumKeyValue(action.value)}`;

      case 'dragAndDrop': {
        const targetLoc = this.requireDragTarget(action);
        const targetCode = this.formatRobotLocator(targetLoc);
        return `    Drag And Drop    ${locatorCode}    ${targetCode}`;
      }

      case 'scroll':
        return `    Execute Javascript    window.scrollBy(${action.scrollOffset?.deltaX ?? 0}, ${action.scrollOffset?.deltaY ?? 0});`;

      case 'sleep':
        return `    Sleep    ${(action.timeoutMs ?? 1000) / 1000}s`;

      case 'takeScreenshot':
        return `    Capture Page Screenshot    screenshots/${rawVal || 'screenshot.png'}`;

      case 'assertVisible':
        return `    Wait Until Element Is Visible    ${locatorCode}    ${action.timeoutMs / 1000}s`;

      case 'assertHidden':
        return `    Element Should Not Be Visible    ${locatorCode}`;

      case 'assertText':
        return `    Wait Until Element Contains    ${locatorCode}    ${expected}    ${action.timeoutMs / 1000}s\n    Element Text Should Be    ${locatorCode}    ${expected}`;

      case 'assertValue':
        return `    Element Attribute Value Should Be    ${locatorCode}    value    ${expected}`;

      case 'assertUrl':
        return `    Location Should Be    ${expected}`;

      default:
        return this.unsupportedAction(action);
    }
  }

  public generateFooter(_session: SessionIR, _options?: GeneratorOptions): string {
    return [
      '',
      '*** Keywords ***',
      'Open Verified Browser',
      '    [Arguments]    ${start_url}',
      '    ${browser}=    Get Environment Variable    AUTOMATEPLUS_BROWSER_EXECUTABLE',
      '    ${driver}=    Get Environment Variable    AUTOMATEPLUS_DRIVER_EXECUTABLE',
      '    ${headless}=    Get Environment Variable    AUTOMATEPLUS_HEADLESS    0',
      '    ${strategy}=    Get Environment Variable    AUTOMATEPLUS_PAGE_LOAD_STRATEGY    eager',
      '    ${options}=    Evaluate    selenium.webdriver.chrome.options.Options()    modules=selenium.webdriver.chrome.options',
      '    Evaluate    setattr($options, "binary_location", $browser)',
      '    Evaluate    setattr($options, "page_load_strategy", $strategy)',
      '    Evaluate    $options.set_capability("timeouts", {"pageLoad": 20000})',
      "    IF    $headless == '1'",
      '        Call Method    ${options}    add_argument    --headless\\=new',
      '        Call Method    ${options}    add_argument    --window-size\\=1440,900',
      '    END',
      '    ${service}=    Evaluate    selenium.webdriver.chrome.service.Service(executable_path=$driver)    modules=selenium.webdriver.chrome.service',
      '    Create Webdriver    Chrome    options=${options}    service=${service}',
      "    IF    $headless != '1'",
      '        Maximize Browser Window',
      '    END',
      '    Go To    ${start_url}',
    ].join('\n');
  }

  private formatRobotLocator(loc: LocatorCandidate): string {
    switch (loc.strategy) {
      case 'testId':
        return `css=[data-testid="${loc.value}"]`;
      case 'xpath':
        return `xpath=${loc.value}`;
      case 'id':
        return `id=${loc.value}`;
      case 'name':
        return `name=${loc.value}`;
      case 'text':
        return `xpath=//*[normalize-space(.)=${JSON.stringify(loc.value)}]`;
      case 'css':
        return `css=${loc.value}`;
      case 'role':
        return `css=[role="${loc.role ?? 'button'}"]`;
      case 'label':
        return `css=[aria-label="${loc.value}"]`;
      case 'accessibilityId':
        return `css=[aria-label="${loc.value}"]`;
      case 'resourceId':
        return `css=[id="${loc.value}"]`;
      default:
        return this.unsupportedLocator(loc);
    }
  }
}
