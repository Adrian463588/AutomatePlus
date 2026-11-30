import { describe, it, expect } from 'vitest';
import { GeneratorFactory } from '../src/factory.js';
import { SessionIR } from '@automate-plus/ir-schema';

describe('Polyglot Code Generators', () => {
  const sampleWebSession: SessionIR = {
    id: 'b0eebc99-9c0b-4ef8-bb6d-6bb9bd380a22',
    projectId: 'c0eebc99-9c0b-4ef8-bb6d-6bb9bd380a33',
    name: 'Login_Flow',
    platform: 'web',
    targetConfig: {
      startUrl: 'https://example.com/login',
    },
    environmentVariables: {},
    steps: [
      {
        id: 'd0eebc99-9c0b-4ef8-bb6d-6bb9bd380a44',
        stepNumber: 1,
        platform: 'web',
        action: 'fill',
        locators: [{ strategy: 'testId', value: 'email-input', score: 100 }],
        value: 'admin@automateplus.io',
        timeoutMs: 5000,
        timestamp: Date.now(),
      },
      {
        id: 'e0eebc99-9c0b-4ef8-bb6d-6bb9bd380a55',
        stepNumber: 2,
        platform: 'web',
        action: 'click',
        locators: [{ strategy: 'testId', value: 'login-button', score: 95 }],
        timeoutMs: 5000,
        timestamp: Date.now(),
      },
      {
        id: 'f0eebc99-9c0b-4ef8-bb6d-6bb9bd380a66',
        stepNumber: 3,
        platform: 'web',
        action: 'assertVisible',
        locators: [{ strategy: 'testId', value: 'dashboard-title', score: 100 }],
        timeoutMs: 5000,
        timestamp: Date.now(),
      },
    ],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };

  it('projects the same Playwright actions into executable Behave steps', async () => {
    const project = await GeneratorFactory.getGenerator('playwright', 'python').generateFullProject(sampleWebSession);
    const find = (path: string) => project.files.find((file) => file.relativePath === path)?.content;
    const feature = find('features/session.feature');
    const definitions = find('features/steps/session_steps.py');
    const assertionId = sampleWebSession.steps[2].id;

    expect(project.manifest.bdd?.adapter).toBe('behave');
    expect(feature).toContain('Given I open the saved target');
    expect(feature).toContain(`Then action ${assertionId} assertVisible`);
    expect(feature).not.toContain('admin@automateplus.io');
    expect(definitions).toContain(`@then("action ${assertionId} assertVisible")`);
    expect(definitions).toContain('expect(page.get_by_test_id("dashboard-title")).to_be_visible()');
    expect(find('requirements.txt')).toContain('behave==');
    expect(find('features/environment.py')).toContain('add_cleanup');
  });

  it('does not heal an assertion against another locator or substitute frame navigation', async () => {
    const generator = GeneratorFactory.getGenerator('playwright', 'typescript');
    const assertion = sampleWebSession.steps[2];
    const project = await generator.generateFullProject({
      ...sampleWebSession, steps: [...sampleWebSession.steps.slice(0, 2), {
        ...assertion, locators: [...assertion.locators ?? [], { strategy: 'css', value: '#dashboard-title', score: 50 }],
      }],
    });
    expect(project.files[0].content).toContain('await expect(page.getByTestId("dashboard-title")).toBeVisible()');
    await expect(generator.generateFullProject({
      ...sampleWebSession, steps: [{ ...sampleWebSession.steps[1], stepNumber: 1, action: 'waitFor', description: 'browserEvent:iframe' }],
    })).rejects.toThrow(/recorded browser event/iu);
  });

  it.each(['javascript', 'typescript'])('awaits the Selenium %s element text assertion', async (language) => {
    const project = await GeneratorFactory.getGenerator('selenium', language).generateFullProject({
      ...sampleWebSession,
      steps: [{ ...sampleWebSession.steps[2], stepNumber: 1, action: 'assertText', expectedValue: 'Dashboard' }],
    });
    const entry = project.files.find((file) => file.relativePath === project.entrypoint)?.content;
    expect(entry).toContain('if (await (await driver.wait(');
    expect(entry).toContain('.getText() !== "Dashboard"');
    if (language === 'typescript') {
      const manifest = project.files.find((file) => file.relativePath === 'package.json');
      expect(JSON.parse(manifest?.content ?? '{}').devDependencies['@types/selenium-webdriver']).toBe('4.1.28');
    }
  });

  it('uses the selected browser and driver for Robot Framework', async () => {
    const project = await GeneratorFactory.getGenerator('robot', 'robot').generateFullProject(sampleWebSession);
    const entry = project.files.find((file) => file.relativePath === project.entrypoint)?.content;
    expect(entry).toContain('Get Environment Variable    AUTOMATEPLUS_BROWSER_EXECUTABLE');
    expect(entry).toContain('Get Environment Variable    AUTOMATEPLUS_DRIVER_EXECUTABLE');
    expect(entry).toContain('Create Webdriver    Chrome    options=${options}    service=${service}');
  });

  it('pins a published Java Playwright artifact and uses the local browser without downloading', async () => {
    const project = await GeneratorFactory.getGenerator('playwright', 'java').generateFullProject(sampleWebSession);
    const entry = project.files.find((file) => file.relativePath === project.entrypoint)?.content;
    const pom = project.files.find((file) => file.relativePath === 'pom.xml')?.content;
    expect(pom).toContain('<artifactId>playwright</artifactId><version>1.49.0</version>');
    expect(entry).toContain('PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD');
    expect(entry).toContain('System.getenv("AUTOMATEPLUS_BROWSER_EXECUTABLE")');
    expect(entry).toContain('options.setExecutablePath(java.nio.file.Path.of(browserExecutable))');
  });

  const sampleAndroidSession: SessionIR = {
    id: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11',
    projectId: 'b0eebc99-9c0b-4ef8-bb6d-6bb9bd380a22',
    name: 'NotiPlusHistory',
    platform: 'android',
    targetConfig: {
      appPackage: 'com.notifplus',
      appActivity: 'com.notifplus.MainActivity',
    },
    environmentVariables: {},
    steps: [
      {
        id: 'c0eebc99-9c0b-4ef8-bb6d-6bb9bd380a33',
        stepNumber: 1,
        platform: 'android',
        action: 'tap',
        locators: [{ strategy: 'text', value: 'Riwayat', score: 100 }],
        timeoutMs: 5000,
        timestamp: Date.now(),
      },
      {
        id: 'd0eebc99-9c0b-4ef8-bb6d-6bb9bd380a44',
        stepNumber: 2,
        platform: 'android',
        action: 'tap',
        locators: [{ strategy: 'text', value: 'Aplikasi', score: 100 }],
        timeoutMs: 5000,
        timestamp: Date.now(),
      },
      {
        id: 'e0eebc99-9c0b-4ef8-bb6d-6bb9bd380a55',
        stepNumber: 3,
        platform: 'android',
        action: 'assertVisible',
        locators: [{ strategy: 'text', value: 'Pengaturan', score: 95 }],
        timeoutMs: 5000,
        timestamp: Date.now(),
      },
    ],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };

  const sampleApiSession: SessionIR = {
    id: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11',
    projectId: 'b0eebc99-9c0b-4ef8-bb6d-6bb9bd380a22',
    name: 'ApiStressTest',
    platform: 'api',
    targetConfig: {},
    environmentVariables: {},
    steps: [
      {
        id: 'c0eebc99-9c0b-4ef8-bb6d-6bb9bd380a33',
        stepNumber: 1,
        platform: 'api',
        action: 'httpRequest',
        apiPayload: {
          method: 'POST',
          url: 'https://api.example.com/v1/auth/login',
          headers: { 'Content-Type': 'application/json' },
          queryParams: {},
          bodyType: 'json',
          bodyContent: '{"email":"load@test.com","pass":"secret"}',
          extractedVariables: [{ variableName: 'token', jsonPath: '.data.token' }],
        },
        timeoutMs: 5000,
        timestamp: Date.now(),
      },
      {
        id: 'd0eebc99-9c0b-4ef8-bb6d-6bb9bd380a44',
        stepNumber: 2,
        platform: 'api',
        action: 'assertStatusCode',
        expectedValue: '200',
        timeoutMs: 5000,
        timestamp: Date.now(),
      },
    ],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };

  // --- Web Generators ---
  it('should generate valid Playwright TypeScript test project', async () => {
    const generator = GeneratorFactory.getGenerator('playwright', 'typescript');
    const project = await generator.generateFullProject(sampleWebSession);

    expect(project.framework).toBe('playwright');
    expect(project.language).toBe('typescript');
    const code = project.files[0].content;
    expect(code).toContain(`import { test, expect } from '@playwright/test';`);
    expect(code).toContain(`await page.goto("https://example.com/login");`);
    expect(code).toContain(`await page.getByTestId("email-input").fill("admin@automateplus.io");`);
  });

  it('selects the strongest observed web target even when recorder scores arrive stale', async () => {
    const generator = GeneratorFactory.getGenerator('playwright', 'typescript');
    const session: SessionIR = {
      ...sampleWebSession,
      name: 'ObservedTargetRanking',
      steps: [{
        ...sampleWebSession.steps[0],
        locators: [
          { strategy: 'css', value: '#email', score: 90 },
          { strategy: 'testId', value: 'email-input', score: 80 },
        ],
      }],
    };

    const project = await generator.generateFullProject(session);

    expect(project.files[0].content).toContain(`page.getByTestId("email-input")`);
    expect(project.files[0].content).toContain(`page.locator("#email")`);
    expect(project.files[0].content).toContain('withLocatorHealing');
    expect(project.files.map((file) => file.relativePath)).toContain('tests/automateplus-healing.ts');
  });

  it('reports generated runtime healing only for generators that emit a retry helper', async () => {
    const supported = await GeneratorFactory.getGenerator('playwright', 'typescript').generateFullProject(sampleWebSession);
    const unsupported = await GeneratorFactory.getGenerator('playwright', 'python').generateFullProject(sampleWebSession);
    const supportedManifest = JSON.parse(supported.files.find((file) => file.relativePath === 'automateplus.manifest.json')?.content ?? '{}');
    const unsupportedManifest = JSON.parse(unsupported.files.find((file) => file.relativePath === 'automateplus.manifest.json')?.content ?? '{}');

    expect(supportedManifest.selfHealing.runtimeRetry.status).toBe('generated');
    expect(unsupportedManifest.selfHealing.runtimeRetry.status).toBe('not-generated');
    expect(unsupported.files.map((file) => file.relativePath)).not.toContain('tests/automateplus-healing.py');
  });

  it('emits an HTML id locator as an id selector for real web targets', async () => {
    const generator = GeneratorFactory.getGenerator('playwright', 'typescript');
    const session: SessionIR = {
      ...sampleWebSession,
      name: 'HtmlIdTarget',
      steps: [{
        ...sampleWebSession.steps[2],
        stepNumber: 1,
        locators: [{ strategy: 'id', value: 'inventory_container', score: 82 }],
      }],
    };

    const project = await generator.generateFullProject(session);

    expect(project.files[0].content).toContain('page.locator("#inventory_container")');
    expect(project.files[0].content).not.toContain('getByTestId("inventory_container")');
  });

  it('selects Android resource IDs above class-name fallbacks during generation', async () => {
    const generator = GeneratorFactory.getGenerator('appium', 'typescript');
    const session: SessionIR = {
      ...sampleAndroidSession,
      name: 'ObservedAndroidTargetRanking',
      steps: [{
        ...sampleAndroidSession.steps[0],
        locators: [
          { strategy: 'role', value: 'android.widget.Button', score: 90 },
          { strategy: 'resourceId', value: 'com.notifplus:id/history', score: 80 },
        ],
      }],
    };

    const project = await generator.generateFullProject(session);
    const generatedSource = project.files.find((file) => file.content.includes('UiSelector'))?.content;

    expect(generatedSource).toContain('UiSelector().resourceId(\\"com.notifplus:id/history\\")');
    expect(generatedSource).toContain('UiSelector().className');
    expect(generatedSource).toContain('withAppiumLocatorHealing');
    expect(project.files.map((file) => file.relativePath)).toContain('tests/automateplus-healing.ts');
  });

  it('ranks a real drag target and never falls back to the document body', async () => {
    const generator = GeneratorFactory.getGenerator('playwright', 'typescript');
    const session: SessionIR = {
      ...sampleWebSession,
      name: 'ObservedDragTargetRanking',
      steps: [{
        ...sampleWebSession.steps[0],
        action: 'dragAndDrop',
        locators: [{ strategy: 'css', value: '#source', score: 100 }],
        dragTarget: {
          locators: [
            { strategy: 'css', value: '#drop-zone', score: 95 },
            { strategy: 'testId', value: 'drop-zone', score: 80 },
          ],
        },
      }],
    };

    const project = await generator.generateFullProject(session);
    const code = project.files[0].content;

    expect(code).toContain('getByTestId("drop-zone")');
    expect(code).not.toContain("page.locator('body')");
  });

  it('should generate valid Playwright JavaScript test project', async () => {
    const generator = GeneratorFactory.getGenerator('playwright', 'javascript');
    const project = await generator.generateFullProject(sampleWebSession);
    expect(project.framework).toBe('playwright');
    expect(project.language).toBe('javascript');
    expect(project.files[0].content).toContain(`import { test, expect } from '@playwright/test';`);
  });

  it('should generate valid Playwright Python test project', async () => {
    const generator = GeneratorFactory.getGenerator('playwright', 'python');
    const project = await generator.generateFullProject(sampleWebSession);
    expect(project.framework).toBe('playwright');
    expect(project.language).toBe('python');
    const code = project.files[0].content;
    expect(code).toContain(`from playwright.sync_api import Page, expect`);
    expect(code).toContain(`page.goto("https://example.com/login")`);
  });

  it('should generate valid Playwright Java test project', async () => {
    const generator = GeneratorFactory.getGenerator('playwright', 'java');
    const project = await generator.generateFullProject(sampleWebSession);
    expect(project.framework).toBe('playwright');
    expect(project.language).toBe('java');
    expect(project.files[0].content).toContain(`import com.microsoft.playwright.*;`);
  });

  it('uses assertion metadata as the canonical expected value for every web generator', async () => {
    const assertionSession: SessionIR = {
      ...sampleWebSession,
      name: 'WebAssertionContract',
      steps: [
        {
          ...sampleWebSession.steps[0],
          action: 'assertText',
          locators: [{ strategy: 'css', value: '#inventory_container', score: 100 }],
          value: undefined,
          expectedValue: undefined,
          assertion: { operator: 'equals', expected: 'Assertion fallback value' },
        },
        {
          ...sampleWebSession.steps[0],
          id: '10000000-0000-4000-8000-000000000045',
          stepNumber: 2,
          action: 'assertUrl',
          value: undefined,
          expectedValue: undefined,
          assertion: { operator: 'equals', expected: 'https://example.com/login' },
        },
      ],
    };

    for (const { framework, language } of GeneratorFactory.getSupportedCombinations().filter((item) => item.platforms.includes('web'))) {
      const project = await GeneratorFactory.getGenerator(framework, language).generateFullProject(assertionSession);
      const code = project.files[0].content;
      expect(code, `${framework}/${language}`).toContain('Assertion fallback value');
    }
  });

  it('requires explicit local browser and driver executables for Selenium generators', async () => {
    const sessionCode = await GeneratorFactory.getGenerator('selenium', 'javascript').generateFullProject(sampleWebSession);
    const pythonCode = await GeneratorFactory.getGenerator('selenium', 'python').generateFullProject(sampleWebSession);
    const javaCode = await GeneratorFactory.getGenerator('selenium', 'java').generateFullProject(sampleWebSession);

    expect(sessionCode.files[0].content).toContain('AUTOMATEPLUS_BROWSER_EXECUTABLE');
    expect(sessionCode.files[0].content).toContain('AUTOMATEPLUS_DRIVER_EXECUTABLE');
    expect(pythonCode.files[0].content).toContain('Service(driver_executable)');
    expect(javaCode.files[0].content).toContain('new ChromeDriver(service, options)');
    expect(javaCode.files[0].content).toContain('driver.get("https://example.com/login")');
  });

  it('should generate valid Cypress TypeScript test project', async () => {
    const generator = GeneratorFactory.getGenerator('cypress', 'typescript');
    const project = await generator.generateFullProject(sampleWebSession);
    expect(project.framework).toBe('cypress');
    expect(project.language).toBe('typescript');
    const code = project.files[0].content;
    expect(code).toContain(`describe("Login_Flow", () => {`);
    expect(code).toContain(`cy.visit("https://example.com/login");`);
    expect(code).toContain('cy.get("[data-testid=\\\"email-input\\\"]").clear().type("admin@automateplus.io");');
  });

  it('should generate valid Cypress JavaScript test project', async () => {
    const generator = GeneratorFactory.getGenerator('cypress', 'javascript');
    const project = await generator.generateFullProject(sampleWebSession);
    expect(project.framework).toBe('cypress');
    expect(project.language).toBe('javascript');
    expect(project.files[0].content).toContain(`describe("Login_Flow", () => {`);
  });

  it('should generate valid Puppeteer TypeScript test project', async () => {
    const generator = GeneratorFactory.getGenerator('puppeteer', 'typescript');
    const project = await generator.generateFullProject(sampleWebSession);
    expect(project.framework).toBe('puppeteer');
    expect(project.files[0].content).toContain(`import puppeteer`);
  });

  it('should generate valid Puppeteer JavaScript test project', async () => {
    const generator = GeneratorFactory.getGenerator('puppeteer', 'javascript');
    const project = await generator.generateFullProject(sampleWebSession);
    expect(project.framework).toBe('puppeteer');
    expect(project.files[0].content).toContain(`import puppeteer from 'puppeteer-core';`);
    expect(project.files[0].content).toContain('AUTOMATEPLUS_BROWSER_EXECUTABLE');
    expect(project.files.find((file) => file.relativePath === 'package.json')?.content).toContain('puppeteer-core');
  });

  it('should generate valid Selenium WebDriver Python test project', async () => {
    const generator = GeneratorFactory.getGenerator('selenium', 'python');
    const project = await generator.generateFullProject(sampleWebSession);
    expect(project.framework).toBe('selenium');
    expect(project.language).toBe('python');
    expect(project.files[0].content).toContain(`from selenium import webdriver`);
  });

  it('should generate valid Selenium WebDriver TypeScript test project', async () => {
    const generator = GeneratorFactory.getGenerator('selenium', 'typescript');
    const project = await generator.generateFullProject(sampleWebSession);
    expect(project.framework).toBe('selenium');
    expect(project.files[0].content).toContain(`import { Builder, By, until, WebDriver, Key } from 'selenium-webdriver';`);
  });

  it('should generate valid Selenium WebDriver Java test project', async () => {
    const generator = GeneratorFactory.getGenerator('selenium', 'java');
    const project = await generator.generateFullProject(sampleWebSession);
    expect(project.framework).toBe('selenium');
    expect(project.files[0].content).toContain(`import org.openqa.selenium.*;`);
  });

  it('should generate valid Robot Framework test suite', async () => {
    const generator = GeneratorFactory.getGenerator('robot', 'robot');
    const project = await generator.generateFullProject(sampleWebSession);
    expect(project.framework).toBe('robot');
    expect(project.files[0].content).toContain(`*** Settings ***`);
    expect(project.files[0].content).toContain(`Library          SeleniumLibrary`);
    expect(project.files[0].content).toContain(`*** Test Cases ***`);
  });

  // --- Android Generators ---
  it('should generate valid Appium Java test project', async () => {
    const generator = GeneratorFactory.getGenerator('appium', 'java');
    const project = await generator.generateFullProject(sampleAndroidSession);
    expect(project.framework).toBe('appium');
    expect(project.files[0].content).toContain(`import io.appium.java_client.android.AndroidDriver;`);
  });

  it('should generate valid Appium Kotlin test project', async () => {
    const generator = GeneratorFactory.getGenerator('appium', 'kotlin');
    const project = await generator.generateFullProject(sampleAndroidSession);
    expect(project.framework).toBe('appium');
    expect(project.language).toBe('kotlin');
    expect(project.files[0].content).toContain(`import io.appium.java_client.android.AndroidDriver`);
  });

  it('should generate valid Appium TypeScript (WDIO) test project', async () => {
    const generator = GeneratorFactory.getGenerator('appium', 'typescript');
    const project = await generator.generateFullProject(sampleAndroidSession);
    expect(project.framework).toBe('appium');
    expect(project.files[0].content).toContain(`import { remote } from 'webdriverio';`);
  });

  it('should generate valid Espresso Kotlin test project', async () => {
    const generator = GeneratorFactory.getGenerator('espresso', 'kotlin');
    const project = await generator.generateFullProject(sampleAndroidSession);
    expect(project.framework).toBe('espresso');
    expect(project.files[0].content).toContain(`import androidx.test.espresso.Espresso.*`);
  });

  it('should generate valid Espresso Java test project', async () => {
    const generator = GeneratorFactory.getGenerator('espresso', 'java');
    const project = await generator.generateFullProject(sampleAndroidSession);
    expect(project.framework).toBe('espresso');
    expect(project.language).toBe('java');
    expect(project.files[0].content).toContain(`import static androidx.test.espresso.Espresso.*;`);
  });

  it('should generate valid Robolectric Kotlin test project', async () => {
    const generator = GeneratorFactory.getGenerator('robolectric', 'kotlin');
    const project = await generator.generateFullProject(sampleAndroidSession);
    expect(project.framework).toBe('robolectric');
    expect(project.files[0].content).toContain(`import org.robolectric.RobolectricTestRunner`);
  });

  it('should generate valid Robolectric Java test project', async () => {
    const generator = GeneratorFactory.getGenerator('robolectric', 'java');
    const project = await generator.generateFullProject(sampleAndroidSession);
    expect(project.framework).toBe('robolectric');
    expect(project.language).toBe('java');
    expect(project.files[0].content).toContain(`import org.robolectric.RobolectricTestRunner;`);
  });

  it('should generate valid Maestro YAML flow for Android', async () => {
    const generator = GeneratorFactory.getGenerator('maestro', 'yaml');
    const project = await generator.generateFullProject(sampleAndroidSession);

    expect(project.framework).toBe('maestro');
    expect(project.language).toBe('yaml');

    const code = project.files[0].content;
    expect(code).toContain('appId: "com.notifplus"');
    expect(code).toContain('- launchApp');
    expect(code).toContain('text: "Riwayat"');
    expect(code).toContain('text: "Aplikasi"');
    expect(code).toContain('text: "Pengaturan"');
    expect(project.files.map((file) => file.relativePath)).toEqual(expect.arrayContaining([
      'automateplus.manifest.json',
      'automateplus.runtime.json',
    ]));
    const runtimeLock = JSON.parse(project.files.find((file) => file.relativePath === 'automateplus.runtime.json')?.content ?? '{}');
    expect(runtimeLock.requiredRuntimePacks).toContain('maestro');
  });

  // --- API Generators ---
  it('should generate valid k6 load testing script for API', async () => {
    const generator = GeneratorFactory.getGenerator('k6', 'javascript');
    const project = await generator.generateFullProject(sampleApiSession);

    expect(project.framework).toBe('k6');
    const code = project.files[0].content;
    expect(code).toContain(`import http from 'k6/http';`);
    expect(code).toContain(`executor: 'constant-arrival-rate'`);
    expect(code).toContain(`https://api.example.com/v1/auth/login`);
  });

  it('should generate valid HTTP TypeScript test project', async () => {
    const generator = GeneratorFactory.getGenerator('http', 'typescript');
    const project = await generator.generateFullProject(sampleApiSession);
    expect(project.framework).toBe('http');
    expect(project.files[0].content).toContain(`import axios, { AxiosResponse } from 'axios';`);
  });

  it('should generate valid HTTP Python test project', async () => {
    const generator = GeneratorFactory.getGenerator('http', 'python');
    const project = await generator.generateFullProject(sampleApiSession);
    expect(project.framework).toBe('http');
    expect(project.files[0].content).toContain(`import requests`);
  });

  it('should generate valid HTTP Java test project', async () => {
    const generator = GeneratorFactory.getGenerator('http', 'java');
    const project = await generator.generateFullProject(sampleApiSession);
    expect(project.framework).toBe('http');
    expect(project.files[0].content).toContain(`import io.restassured.RestAssured;`);
  });

  it('should reject unsupported combination with CapabilityError', () => {
    expect(() => GeneratorFactory.getGenerator('cypress', 'python')).toThrow('CapabilityError');
    expect(() => GeneratorFactory.getGenerator('espresso', 'python')).toThrow('CapabilityError');
  });
});
