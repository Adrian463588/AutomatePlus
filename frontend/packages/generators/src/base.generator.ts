import {
  ActionIR,
  LocatorCandidate,
  SecretRef,
  SessionIR,
  SessionIRSchema,
} from '@automate-plus/ir-schema';
import {
  CapabilityManifest,
  CapabilityResult,
  GeneratedFile,
  GeneratedProject,
  GeneratorOptions,
  ICodeGenerator,
  RuntimeContextSpec,
  ValidationResult,
  CapabilityError,
} from '@automate-plus/contracts';
import { rankLocators, selectBestLocator } from '@automate-plus/selector-engine';
import { createCapabilityManifest } from './capabilities.js';

const MAX_GENERATED_HEALING_CANDIDATES = 8;

export abstract class BaseCodeGenerator implements ICodeGenerator {
  public abstract readonly framework: string;
  public abstract readonly language: string;
  public abstract readonly supportedPlatforms: readonly ('web' | 'android' | 'api')[];
  public get manifest(): CapabilityManifest {
    return createCapabilityManifest(this.framework, this.language, this.supportedPlatforms[0]);
  }

  public supports(action: ActionIR): boolean {
    return this.supportedPlatforms.includes(action.platform) && this.manifest.supportedActions.includes(action.action);
  }

  public supportsSession(session: SessionIR): CapabilityResult {
    const webControlAdapter = this.framework === 'cypress' || (this.framework === 'playwright' && this.language !== 'java');
    const observationOnly = session.steps.find((step) => step.platform === 'web' && (
      ['browserEvent:popup', 'browserEvent:iframe', 'browserEvent:fileChooser', 'browserEvent:multiSelect'].includes(step.description ?? '')
      || (!webControlAdapter && ['browserEvent:select', 'browserEvent:check'].includes(step.description ?? ''))
    ));
    if (observationOnly) {
      return { supported: false, reason: 'A recorded browser event at step ' + observationOnly.stepNumber
        + ' has no replay implementation for ' + this.framework + '/' + this.language + '.' };
    }
    const unsupported = session.steps.filter((s) => !this.supports(s));
    if (unsupported.length > 0) {
      return {
        supported: false,
        unsupportedActions: unsupported.map((u) => u.action),
        reason: `Framework '${this.framework}' (${this.language}) does not support platform '${session.platform}' actions: ${unsupported.map((u) => u.action).join(', ')}`,
      };
    }
    return { supported: true };
  }

  public abstract generateHeader(session: SessionIR, options?: GeneratorOptions): string;
  public abstract generateStep(action: ActionIR, session: SessionIR, options?: GeneratorOptions): string;
  public abstract generateFooter(session: SessionIR, options?: GeneratorOptions): string;

  public async generateFullProject(
    session: SessionIR,
    options?: GeneratorOptions
  ): Promise<GeneratedProject> {
    this.validateSessionInput(session);
    const capability = this.supportsSession(session);
    if (!capability.supported) {
      throw new CapabilityError(capability.reason ?? 'Session is not supported by the selected generator', {
        framework: this.framework,
        language: this.language,
        unsupportedActions: capability.unsupportedActions ?? [],
      });
    }

    const header = this.generateHeader(session, options);
    const generatedSteps = session.steps.map((step) => ({
      step,
      code: options?.nativeWebOrigin ? this.generateInstrumentedWebStep(step, session, options) : this.generateStep(step, session, options),
    }));
    const steps = generatedSteps
      .map(({ code }) => code)
      .filter((line) => line.trim().length > 0)
      .join('\n');
    const footer = this.generateFooter(session, options);

    const fullContent = [header, steps, footer].filter(Boolean).join('\n');

    const fileName = this.generatedFileName(session);
    const entrypoint = this.generatedEntrypoint(session, fileName);

    const files: GeneratedFile[] = [
      {
        relativePath: entrypoint,
        content: fullContent,
        language: this.language,
      },
    ];

    files.push(...this.generateSupportFiles(session, files[0].relativePath));

    const project: GeneratedProject = {
      framework: this.framework,
      language: this.language,
      files,
      manifest: this.manifest,
      entrypoint: files[0].relativePath,
      runtimeRequirements: this.manifest.requiredRuntimePacks,
    };

    const validation = await this.validate(project);
    if (!validation.valid) {
      throw new CapabilityError('Generated project failed truthful validation.', {
        framework: this.framework,
        language: this.language,
        errors: validation.errors ?? [],
      });
    }
    return project;
  }

  protected generateSupportFiles(session: SessionIR, entrypoint: string): GeneratedFile[] {
    const projectName = session.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    if (!projectName) {
      throw new CapabilityError('Session name must produce a valid generated project name.', {
        framework: this.framework,
        language: this.language,
        sessionName: session.name,
      });
    }
    const manifestFile: GeneratedFile = {
      relativePath: 'automateplus.manifest.json',
      language: 'json',
      content: JSON.stringify(
        {
          schemaVersion: 1,
          framework: this.framework,
          language: this.language,
          entrypoint,
          capability: this.manifest,
          selfHealing: {
            evidencePolicy: 'recorded-locators-only',
            maxCandidatesPerAction: MAX_GENERATED_HEALING_CANDIDATES,
            targetSelection: 'deterministic-platform-aware-ranking',
            runtimeRetry: this.supportsGeneratedHealing()
              ? { status: 'generated', policy: 'retry-ordered-recorded-locators-only' }
              : { status: 'not-generated', reason: 'This framework/language generator emits ranked locator evidence but has no production retry helper.' },
          },
          validation: ['format', 'lint', 'typecheck-or-compile', 'local-smoke'],
        },
        null,
        2,
      ),
    };
    const locatorEvidenceFile: GeneratedFile = {
      relativePath: 'automateplus.locators.json',
      language: 'json',
      content: JSON.stringify(this.generateLocatorEvidence(session), null, 2),
    };
    const webSupport: GeneratedFile[] = session.platform === 'web' ? [{
      relativePath: 'README.md',
      language: 'markdown',
      content: [
        '# Generated Web test',
        '',
        'Provision the pinned dependencies and browser separately. Run from this directory using the local runtime.',
        '',
        '`' + this.testCommand(entrypoint) + '`',
        '',
        'See `automateplus.runtime.json` for dependency versions and `automateplus.locators.json` for action IDs and locator evidence.',
        'Supply any referenced environment variables outside this project. Use a fresh state and only an authorized target.',
        ...(['selenium', 'robot'].includes(this.framework)
          ? ['', 'Set `AUTOMATEPLUS_BROWSER_EXECUTABLE` and `AUTOMATEPLUS_DRIVER_EXECUTABLE` to a matching local Chrome and ChromeDriver pair.']
          : []),
        ...(this.framework === 'playwright' && this.language === 'java'
          ? ['', 'Set `AUTOMATEPLUS_BROWSER_EXECUTABLE` to a local Chromium executable or provision the Playwright browser before running. Set `AUTOMATEPLUS_HEADLESS=1` to run headless.']
          : []),
        ...(this.framework === 'robot' || (this.framework === 'selenium' && this.language !== 'java')
          ? ['Set `AUTOMATEPLUS_HEADLESS=1` for headless execution. The default page-load strategy is `eager`.']
          : []),
        ...(this.manifest.bdd ? ['', 'For Gherkin execution, run `' + this.manifest.bdd.runCommand + '`.'] : []),
      ].join('\n') + '\n',
    }] : [];
    if (this.framework === 'cypress') {
      webSupport.push({
        relativePath: 'cypress.config.cjs',
        language: 'javascript',
        content: "const { defineConfig } = require('cypress');\nmodule.exports = defineConfig({\n  e2e: { specPattern: 'tests/**/*.test.{js,ts}', supportFile: false },\n  video: false, screenshotOnRunFailure: false,\n});\n",
      });
    }
    if (this.framework === 'playwright' && ['javascript', 'typescript'].includes(this.language)) {
      webSupport.push({
        relativePath: 'playwright.config.js',
        language: 'javascript',
        content: [
          "import { defineConfig } from '@playwright/test';",
          'export default defineConfig({',
          "  testDir: './tests', workers: 1, retries: 0,",
          "  reporter: [['list'], ['junit', { outputFile: 'reports/junit.xml' }]],",
          '  use: {',
          '    channel: process.env.AUTOMATEPLUS_BROWSER_CHANNEL || undefined,',
          "    headless: process.env.AUTOMATEPLUS_HEADED !== '1',",
          '    launchOptions: { executablePath: process.env.AUTOMATEPLUS_BROWSER_EXECUTABLE || undefined },',
          '  },',
          '});',
          '',
        ].join('\n'),
      });
    }

    if (this.language === 'typescript' || this.language === 'javascript') {
      const dependency = this.runtimeDependency();
      const files: GeneratedFile[] = [
        manifestFile,
        locatorEvidenceFile,
        {
          relativePath: 'package.json',
          language: 'json',
          content: JSON.stringify(
            {
              name: projectName,
              private: true,
              type: 'module',
              scripts: {
                ...(this.language === 'typescript' && ['appium', 'puppeteer', 'selenium'].includes(this.framework)
                  ? { build: 'tsc -p tsconfig.json' }
                  : {}),
                test: this.testCommand(entrypoint),
              },
              dependencies: dependency ? { [dependency.name]: dependency.version } : {},
              devDependencies: this.language === 'typescript'
                ? this.typescriptDevDependencies()
                : {},
            },
            null,
            2,
          ),
        },
      ];
      if (this.language === 'typescript') files.push(this.typescriptConfigFile());
      const healingSupport = this.generateHealingSupportFile();
      if (healingSupport) files.push(healingSupport);
      files.push(this.runtimeLockFile(entrypoint), ...webSupport);
      return files;
    }

    if (this.language === 'python' || this.language === 'robot') {
      return [
        manifestFile,
        locatorEvidenceFile,
        { relativePath: 'requirements.txt', language: 'text', content: `${this.pythonDependency()}\n` },
        this.runtimeLockFile(entrypoint),
        ...webSupport,
      ];
    }

    if (this.language === 'yaml') {
      return [manifestFile, locatorEvidenceFile, this.runtimeLockFile(entrypoint)];
    }

    if (this.language === 'java') {
      if (this.framework === 'espresso' || this.framework === 'robolectric') {
        return [
          manifestFile,
          locatorEvidenceFile,
          { relativePath: 'build.gradle.kts', language: 'kotlin', content: this.androidGradleFile() },
          this.runtimeLockFile(entrypoint),
        ];
      }
      return [
        manifestFile,
        locatorEvidenceFile,
        {
          relativePath: 'pom.xml',
          language: 'xml',
          content: this.javaBuildFile(projectName),
        },
        this.runtimeLockFile(entrypoint),
        ...webSupport,
      ];
    }

    if (this.language === 'kotlin') {
      return [
        manifestFile,
        locatorEvidenceFile,
        {
          relativePath: 'build.gradle.kts',
          language: 'kotlin',
          content: this.framework === 'espresso' || this.framework === 'robolectric'
            ? this.androidGradleFile()
            : this.kotlinBuildFile(),
        },
        this.runtimeLockFile(entrypoint),
      ];
    }

    return [manifestFile, locatorEvidenceFile];
  }

  /**
   * Carry the same observed locator evidence used by the in-app runner into
   * every generated project. Candidates are never invented and are bounded so
   * long sessions cannot create unbounded generated output or retry work.
   */
  private generateLocatorEvidence(session: SessionIR): Record<string, unknown> {
    return {
      schemaVersion: 1,
      policy: 'recorded-evidence-only',
      maxCandidatesPerAction: MAX_GENERATED_HEALING_CANDIDATES,
      platform: session.platform,
      actions: session.steps.map((action) => ({
        stepId: action.id,
        stepNumber: action.stepNumber,
        action: action.action,
        candidates: this.getGeneratedLocatorCandidates(action),
        ...(action.dragTarget
          ? { dragTargetCandidates: rankLocators(action.dragTarget.locators, action.platform).slice(0, MAX_GENERATED_HEALING_CANDIDATES) }
          : {}),
      })),
    };
  }

  protected getGeneratedLocatorCandidates(action: ActionIR): LocatorCandidate[] {
    return rankLocators(action.locators ?? [], action.platform).slice(0, MAX_GENERATED_HEALING_CANDIDATES);
  }

  private generateInstrumentedWebStep(step: ActionIR, session: SessionIR, options: GeneratorOptions): string {
    return '    await test.step(' + JSON.stringify(step.id) + ', async () => {\n'
      + this.generateStep(step, session, options) + '\n    });';
  }

  private generateHealingSupportFile(): GeneratedFile | undefined {
    if (this.framework === 'playwright' && (this.language === 'typescript' || this.language === 'javascript')) {
      const typed = this.language === 'typescript';
      return {
        relativePath: `tests/automateplus-healing.${this.language === 'typescript' ? 'ts' : 'js'}`,
        language: this.language,
        content: [
          ...(typed ? ["import type { Locator } from '@playwright/test';", ''] : []),
          '/** Resolve a unique target before committing an action. */',
          typed
            ? 'export async function withLocatorHealing<T>(actionId: string, candidates: readonly (() => Locator)[], semantic: readonly boolean[], operation: (locator: Locator) => Promise<T>, timeout: number): Promise<T> {'
            : 'export async function withLocatorHealing(actionId, candidates, semantic, operation, timeout) {',
          '  const [primary, ...fallbacks] = candidates.map((candidate) => candidate());',
          '  await primary.waitFor({ state: "attached", timeout }).catch(() => undefined);',
          '  const primaryCount = await primary.count();',
          '  if (primaryCount === 1) return operation(primary);',
          "  if (primaryCount > 1) throw new Error('Ambiguous primary locator for action ' + actionId);",
          '  for (const [index, candidate] of fallbacks.entries()) {',
          '    if (await candidate.count() !== 1) continue;',
          '    for (const [otherIndex, other] of fallbacks.entries()) {',
          '      if (index === otherIndex || (!semantic[index + 1] && !semantic[otherIndex + 1])) continue;',
          '      if (await other.count() !== 1 || await candidate.and(other).count() !== 1) continue;',
          "      console.info(JSON.stringify({ event: 'locator-resolved', actionId, candidateIndex: index + 1 }));",
          '      return operation(candidate);',
          '    }',
          '  }',
          "  throw new Error('No uniquely corroborated locator for action ' + actionId);",
          '}',
          '',
        ].join('\n'),
      };
    }

    if (this.framework === 'appium' && (this.language === 'typescript' || this.language === 'javascript')) {
      return {
        relativePath: `tests/automateplus-healing.${this.language === 'typescript' ? 'ts' : 'js'}`,
        language: this.language,
        content: this.language === 'typescript'
          ? `type DriverLike<TElement> = { $: (selector: string) => Promise<TElement> };

/** Retries only selectors captured in ActionIR, in ranked order. */
export async function withAppiumLocatorHealing<TElement, TResult>(
  driver: DriverLike<TElement>,
  actionId: string,
  selectors: readonly string[],
  operation: (element: TElement) => Promise<TResult>,
): Promise<TResult> {
  let lastError: unknown;
  for (const selector of selectors) {
    try {
      return await operation(await driver.$(selector));
    } catch (error: unknown) {
      lastError = error;
    }
  }
  throw new Error('Action ' + actionId + ' failed for every recorded Android selector: ' + String(lastError));
}
`
          : `/** Retries only selectors captured in ActionIR, in ranked order. */
export async function withAppiumLocatorHealing(driver, actionId, selectors, operation) {
  let lastError;
  for (const selector of selectors) {
    try {
      return await operation(await driver.$(selector));
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error('Action ' + actionId + ' failed for every recorded Android selector: ' + String(lastError));
}
`,
      };
    }

    return undefined;
  }

  private supportsGeneratedHealing(): boolean {
    return (this.framework === 'playwright' || this.framework === 'appium')
      && (this.language === 'typescript' || this.language === 'javascript');
  }

  private runtimeDependency(): { name: string; version: string } | undefined {
    const dependencies: Record<string, { name: string; version: string }> = {
      playwright: { name: '@playwright/test', version: '1.49.1' },
      cypress: { name: 'cypress', version: '13.17.0' },
      puppeteer: { name: 'puppeteer-core', version: '25.18.1' },
      selenium: { name: 'selenium-webdriver', version: '4.27.0' },
      appium: { name: 'webdriverio', version: '9.15.0' },
      http: { name: 'axios', version: '1.7.9' },
    };
    return dependencies[this.framework];
  }

  private runtimeLockFile(entrypoint: string): GeneratedFile {
    return {
      relativePath: 'automateplus.runtime.json',
      language: 'json',
      content: JSON.stringify({
        schemaVersion: 1,
        architecture: 'win-x64',
        framework: this.framework,
        language: this.language,
        generatorId: this.manifest.id,
        requiredRuntimePacks: this.manifest.requiredRuntimePacks,
        requiredRuntimes: this.manifest.requiredRuntimes,
        installMode: 'offline-after-explicit-install',
        runCommand: this.testCommand(entrypoint),
        dependencyVersions: this.dependencyVersions(),
      }, null, 2),
    };
  }

  private typescriptConfigFile(): GeneratedFile {
    const types = this.framework === 'cypress' ? ['cypress', 'node'] : undefined;
    return {
      relativePath: 'tsconfig.json',
      language: 'json',
      content: JSON.stringify({
        compilerOptions: {
          target: 'ES2022',
          module: 'NodeNext',
          moduleResolution: 'NodeNext',
          strict: true,
          esModuleInterop: true,
          skipLibCheck: true,
          rootDir: '.',
          outDir: 'dist',
          ...(types ? { types } : {}),
        },
        include: ['tests/**/*.ts'],
      }, null, 2),
    };
  }

  private testCommand(entrypoint: string): string {
    if (this.language === 'python') return `python -m pytest ${entrypoint}`;
    if (this.language === 'robot') return `robot ${entrypoint}`;
    if (this.language === 'java') return 'mvn -o -q test';
    if (this.language === 'kotlin') return 'gradle --offline test';
    if (this.language === 'typescript' && ['appium', 'http', 'puppeteer', 'selenium'].includes(this.framework)) {
      return `npm run build && node dist/${entrypoint.replace(/\.ts$/u, '.js')}`;
    }
    if (this.language === 'javascript' && ['appium', 'puppeteer', 'selenium'].includes(this.framework)) {
      return `node ${entrypoint}`;
    }
    switch (this.framework) {
      case 'playwright':
        return `playwright test ${entrypoint}`;
      case 'cypress':
        return `cypress run --spec ${entrypoint}`;
      case 'k6':
        return `k6 run ${entrypoint}`;
      case 'robot':
        return `robot ${entrypoint}`;
      default:
        return `node ${entrypoint}`;
    }
  }

  private pythonDependency(): string {
    if (this.framework === 'robot') return 'robotframework==7.1.1\nrobotframework-seleniumlibrary==6.6.1\nrobotframework-pythonlibcore==4.4.1\nselenium==4.27.1';
    if (this.framework === 'playwright') return 'pytest==8.3.4\nplaywright==1.49.1\nbehave==1.2.6';
    if (this.framework === 'selenium') return 'pytest==8.3.4\nselenium==4.27.1';
    return 'pytest==8.3.4\nrequests==2.32.3';
  }

  private dependencyVersions(): Record<string, string> {
    const dependency = this.runtimeDependency();
    if (this.language === 'python' || this.language === 'robot') {
      return Object.fromEntries(
        this.pythonDependency()
          .split('\n')
          .filter(Boolean)
          .map((line) => {
            const [name, version] = line.split('==');
            return [name, version];
          }),
      );
    }
    if (this.language === 'java') {
      if (this.framework === 'espresso' || this.framework === 'robolectric') return this.androidDependencyVersions();
      const dependency = this.javaDependency();
      return {
        [dependency.coordinate]: dependency.version,
        'org.junit.jupiter:junit-jupiter': '5.11.3',
      };
    }
    if (this.language === 'kotlin') {
      if (this.framework === 'espresso' || this.framework === 'robolectric') return this.androidDependencyVersions();
      const dependency = this.kotlinDependency();
      return {
        [dependency.coordinate]: dependency.version,
        'org.jetbrains.kotlin:kotlin-test': '2.0.21',
      };
    }
    return {
      ...(dependency ? { [dependency.name]: dependency.version } : {}),
      ...(this.language === 'typescript' ? this.typescriptDevDependencies() : {}),
    };
  }

  private typescriptDevDependencies(): Record<string, string> {
    return {
      '@types/node': '22.10.2',
      typescript: '5.7.2',
      ...(this.framework === 'selenium' ? { '@types/selenium-webdriver': '4.1.28' } : {}),
    };
  }

  private javaDependency(): { coordinate: string; version: string } {
    const dependencies: Record<string, { coordinate: string; version: string }> = {
      appium: { coordinate: 'io.appium:java-client', version: '9.4.0' },
      http: { coordinate: 'io.rest-assured:rest-assured', version: '5.5.0' },
      playwright: { coordinate: 'com.microsoft.playwright:playwright', version: '1.49.0' },
      selenium: { coordinate: 'org.seleniumhq.selenium:selenium-java', version: '4.27.0' },
    };
    const dependency = dependencies[this.framework];
    if (!dependency) {
      throw new CapabilityError(`Framework '${this.framework}' does not have a pinned Java dependency contract.`, {
        framework: this.framework,
        language: this.language,
      });
    }
    return dependency;
  }

  private kotlinDependency(): { coordinate: string; version: string } {
    const dependencies: Record<string, { coordinate: string; version: string }> = {
      appium: { coordinate: 'io.appium:java-client', version: '9.4.0' },
      http: { coordinate: 'io.rest-assured:rest-assured', version: '5.5.0' },
    };
    const dependency = dependencies[this.framework];
    if (!dependency) {
      throw new CapabilityError(`Framework '${this.framework}' does not have a pinned Kotlin dependency contract.`, {
        framework: this.framework,
        language: this.language,
      });
    }
    return dependency;
  }

  private androidDependencyVersions(): Record<string, string> {
    const plugin = this.framework === 'espresso' ? 'com.android.test' : 'com.android.library';
    return {
      [`plugin:${plugin}`]: '8.7.3',
      'plugin:org.jetbrains.kotlin.android': '2.0.21',
      ...(this.framework === 'espresso'
        ? {
          'androidx.test:runner': '1.6.2',
          'androidx.test:rules': '1.6.1',
          'androidx.test.espresso:espresso-core': '3.6.1',
          'androidx.test.ext:junit': '1.2.1',
        }
        : {
          'junit:junit': '4.13.2',
          'org.robolectric:robolectric': '4.14.1',
          'androidx.test:core': '1.6.1',
          'androidx.test.espresso:espresso-core': '3.6.1',
        }),
    };
  }

  private javaBuildFile(projectName: string): string {
    const { coordinate, version } = this.javaDependency();
    const [groupId, artifactId] = coordinate.split(':');
    const dependency = `<groupId>${groupId}</groupId><artifactId>${artifactId}</artifactId><version>${version}</version>`;
    return `<project xmlns="http://maven.apache.org/POM/4.0.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"\n  xsi:schemaLocation="http://maven.apache.org/POM/4.0.0 https://maven.apache.org/xsd/maven-4.0.0.xsd">\n  <modelVersion>4.0.0</modelVersion>\n  <groupId>com.automateplus.generated</groupId>\n  <artifactId>${projectName}</artifactId>\n  <version>1.0.0</version>\n  <properties><maven.compiler.release>17</maven.compiler.release><project.build.sourceEncoding>UTF-8</project.build.sourceEncoding></properties>\n  <dependencies><dependency>${dependency}</dependency><dependency><groupId>org.junit.jupiter</groupId><artifactId>junit-jupiter</artifactId><version>5.11.3</version><scope>test</scope></dependency></dependencies>\n  <build><plugins><plugin><groupId>org.apache.maven.plugins</groupId><artifactId>maven-surefire-plugin</artifactId><version>3.5.2</version></plugin></plugins></build>\n</project>\n`;
  }

  private kotlinBuildFile(): string {
    const dependency = this.framework === 'appium'
      ? 'testImplementation("io.appium:java-client:9.4.0")'
      : this.framework === 'http'
        ? 'testImplementation("io.rest-assured:rest-assured:5.5.0")'
        : undefined;
    if (!dependency) {
      throw new CapabilityError(`Framework '${this.framework}' does not have a Kotlin/JVM project contract.`, {
        framework: this.framework,
        language: this.language,
      });
    }
    return `plugins { kotlin("jvm") version "2.0.21" }\n\nrepositories { mavenCentral() }\n\ndependencies {\n  testImplementation(kotlin("test"))\n  ${dependency}\n}\n\ntasks.test { useJUnitPlatform() }\n`;
  }

  private androidGradleFile(): string {
    if (this.framework === 'espresso') {
      return `plugins {\n  id("com.android.test") version "8.7.3"\n  id("org.jetbrains.kotlin.android") version "2.0.21"\n}\n\nandroid {\n  namespace = "com.automateplus.tests"\n  compileSdk = 35\n  defaultConfig {\n    minSdk = 26\n    targetSdk = 35\n    testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"\n  }\n  targetProjectPath = ":app"\n}\n\ndependencies {\n  androidTestImplementation("androidx.test:runner:1.6.2")\n  androidTestImplementation("androidx.test:rules:1.6.1")\n  androidTestImplementation("androidx.test.espresso:espresso-core:3.6.1")\n  androidTestImplementation("androidx.test.ext:junit:1.2.1")\n}\n`;
    }
    return `plugins {\n  id("com.android.library") version "8.7.3"\n  id("org.jetbrains.kotlin.android") version "2.0.21"\n}\n\nandroid {\n  namespace = "com.automateplus.tests"\n  compileSdk = 35\n  defaultConfig { minSdk = 26 }\n}\n\ndependencies {\n  testImplementation("junit:junit:4.13.2")\n  testImplementation("org.robolectric:robolectric:4.14.1")\n  testImplementation("androidx.test:core:1.6.1")\n  testImplementation("androidx.test.espresso:espresso-core:3.6.1")\n}\n`;
  }

  private generatedFileName(session: SessionIR): string {
    const slug = session.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'automateplus_test';
    if (this.language === 'python') return `test_${slug}.py`;
    if (this.language === 'java' || this.language === 'kotlin') {
      const suffix = this.framework === 'http' ? 'ApiTest' : 'Test';
      return `${this.generatedClassName(session.name)}${suffix}.${this.getFileExtension()}`;
    }
    return `${slug}.test.${this.getFileExtension()}`;
  }

  private generatedEntrypoint(session: SessionIR, fileName: string): string {
    if (this.language === 'java' || this.language === 'kotlin') {
      const sourceRoot = this.framework === 'espresso'
        ? `app/src/androidTest/${this.language === 'kotlin' ? 'kotlin' : 'java'}`
        : this.framework === 'robolectric'
          ? `src/test/${this.language === 'kotlin' ? 'kotlin' : 'java'}`
          : this.language === 'kotlin'
            ? 'src/test/kotlin'
            : 'src/test/java';
      return `${sourceRoot}/com/automateplus/tests/${fileName}`;
    }
    return `tests/${fileName}`;
  }

  protected generatedClassName(value: string): string {
    const pascal = value
      .replace(/[^a-zA-Z0-9]+(.)/g, (_, character: string) => character.toUpperCase())
      .replace(/^[a-z]/u, (character) => character.toUpperCase())
      .replace(/[^a-zA-Z0-9]/gu, '');
    return /^[A-Za-z]/u.test(pascal) ? pascal : `Generated${pascal}`;
  }

  public async validate(project: GeneratedProject): Promise<ValidationResult> {
    const errors: string[] = [];
    for (const file of project.files) {
      if (/(^|\n)\s*(\/\/|#)\s*Action:/u.test(file.content)) {
        errors.push(`${file.relativePath} contains an unsupported action comment fallback`);
      }
      if (/\bTODO\b|50%,50%|isRoot\(\)|By\.xpath\("\/\*"\)|\bunresolved\b|-(?:maven|gradle)-artifact\b/u.test(file.content)) {
        errors.push(`${file.relativePath} contains fabricated generator output`);
      }
    }
    if (project.entrypoint !== project.files[0]?.relativePath) {
      errors.push('Generated entrypoint does not reference the first generated test file');
    }
    return { valid: errors.length === 0, errors };
  }

  protected unsupportedAction(action: ActionIR): never {
    throw new CapabilityError(`Action '${action.action}' is not implemented by ${this.framework}/${this.language}.`, {
      framework: this.framework,
      language: this.language,
      action: action.action,
    });
  }

  protected requireLocator(action: ActionIR): LocatorCandidate {
    const locator = this.getPrimaryLocator(action);
    if (!locator) {
      throw new CapabilityError(`Action '${action.action}' requires an explicit locator.`, {
        framework: this.framework,
        language: this.language,
        action: action.action,
        stepId: action.id,
      });
    }
    return locator;
  }

  protected requireDragTarget(action: ActionIR): LocatorCandidate {
    const locator = selectBestLocator(action.dragTarget?.locators, action.platform);
    if (!locator) {
      throw new CapabilityError(`Action '${action.action}' requires an explicit drag target locator.`, {
        framework: this.framework,
        language: this.language,
        action: action.action,
        stepId: action.id,
      });
    }
    return locator;
  }

  protected requireExpectedNumber(action: ActionIR, minimum?: number, maximum?: number): number {
    const raw = action.expectedValue ?? action.assertion?.expected;
    const value = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : Number.NaN;
    if (!Number.isFinite(value) || (minimum !== undefined && value < minimum) || (maximum !== undefined && value > maximum)) {
      throw new CapabilityError(`Action '${action.action}' requires a valid numeric expected value.`, {
        framework: this.framework,
        language: this.language,
        action: action.action,
        expectedValue: raw,
      });
    }
    return value;
  }

  protected unsupportedLocator(locator: LocatorCandidate): never {
    throw new CapabilityError(`Locator strategy '${locator.strategy}' is not supported by ${this.framework}/${this.language}.`, {
      framework: this.framework,
      language: this.language,
      locatorStrategy: locator.strategy,
    });
  }

  protected requireTargetField(session: SessionIR, field: 'appPackage' | 'appActivity' | 'startUrl'): string {
    const value = session.targetConfig[field];
    if (!value) {
      throw new CapabilityError(`Generation requires targetConfig.${field} from the user IR.`, {
        framework: this.framework,
        language: this.language,
        field,
      });
    }
    return value;
  }

  protected requireAndroidPackage(session: SessionIR): string {
    const value = this.requireTargetField(session, 'appPackage');
    if (!/^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*$/u.test(value)) {
      throw new CapabilityError('Android generation requires a valid package identifier from targetConfig.appPackage.', {
        framework: this.framework,
        language: this.language,
        field: 'appPackage',
        value,
      });
    }
    return value;
  }

  protected requireJavaActivityClass(session: SessionIR): string {
    const value = this.requireTargetField(session, 'appActivity');
    if (!/^(?:[A-Za-z_][A-Za-z0-9_]*\.)+[A-Z_$][A-Za-z0-9_$]*$/u.test(value)) {
      throw new CapabilityError(
        'Espresso and Robolectric require a fully qualified Java/Kotlin activity class. Android component notation such as .MainActivity cannot be converted safely.',
        {
          framework: this.framework,
          language: this.language,
          field: 'appActivity',
          value,
        },
      );
    }
    return value;
  }

  protected getAndroidResourceReference(session: SessionIR, locator: LocatorCandidate): string {
    const resourceName = locator.value.split('/').pop() ?? '';
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/u.test(resourceName)) {
      throw new CapabilityError('Android resourceId must end with a valid compiled resource name.', {
        framework: this.framework,
        language: this.language,
        locator: locator.value,
      });
    }
    return `${this.requireAndroidPackage(session)}.R.id.${resourceName}`;
  }

  protected getXPathLiteral(value: string): string {
    if (!value.includes("'")) return `'${value}'`;
    if (!value.includes('"')) return `"${value}"`;
    const parts = value.split("'");
    const expressions: string[] = [];
    parts.forEach((part, index) => {
      expressions.push(`'${part}'`);
      if (index < parts.length - 1) expressions.push('"\'"');
    });
    return `concat(${expressions.join(', ')})`;
  }

  private validateSessionInput(session: SessionIR): void {
    const parsed = SessionIRSchema.safeParse(session);
    if (!parsed.success) {
      throw new CapabilityError('Session IR validation failed before generation.', {
        framework: this.framework,
        language: this.language,
        issues: parsed.error.issues.map((issue) => ({ path: issue.path, message: issue.message })),
      });
    }
    if (session.platform !== this.supportedPlatforms[0]) {
      throw new CapabilityError(`Session platform '${session.platform}' is not supported by ${this.framework}/${this.language}.`, {
        framework: this.framework,
        language: this.language,
        platform: session.platform,
      });
    }

    if (session.platform === 'android') {
      this.requireAndroidPackage(session);
      if (this.framework === 'espresso' || this.framework === 'robolectric') {
        this.requireJavaActivityClass(session);
      }
    }

    const locatorActions = new Set([
      'click', 'doubleClick', 'rightClick', 'hover', 'fill', 'clear', 'waitFor', 'dragAndDrop',
      'tap', 'doubleTap', 'longPress', 'drag', 'pinch', 'assertVisible', 'assertHidden',
      'assertText', 'assertValue', 'assertAttribute',
    ]);
    for (const action of session.steps) {
      if (locatorActions.has(action.action)) this.requireLocator(action);
      if ((action.action === 'drag' || action.action === 'dragAndDrop')) this.requireDragTarget(action);
      if (action.action === 'httpRequest' && !action.apiPayload) this.unsupportedAction(action);
      if (action.action === 'navigate' && !action.value) this.unsupportedAction(action);
      if (action.action === 'fill' && action.value === undefined) this.unsupportedAction(action);
      if (action.action === 'pressKey' && typeof action.value !== 'string') this.unsupportedAction(action);
      if (action.action === 'scroll' && !action.scrollOffset) this.unsupportedAction(action);
      if (action.action === 'swipe' && !action.swipeVector) this.unsupportedAction(action);
      if (['assertText', 'assertValue', 'assertAttribute', 'assertUrl', 'assertStatusCode', 'assertJsonPath', 'assertHeader', 'assertResponseTime'].includes(action.action)
        && action.expectedValue === undefined && action.assertion?.expected === undefined) {
        this.unsupportedAction(action);
      }
      if (['assertAttribute', 'assertJsonPath', 'assertHeader'].includes(action.action) && !action.attributeName && !action.assertion?.jsonPath && !action.assertion?.headerName) {
        this.unsupportedAction(action);
      }
    }
  }

  protected getPrimaryLocator(action: ActionIR): LocatorCandidate | undefined {
    return this.getGeneratedLocatorCandidates(action)[0] ?? selectBestLocator(action.locators, action.platform);
  }

  protected hasExplicitNavigate(session: SessionIR): boolean {
    return session.steps.some((step) => step.action === 'navigate');
  }

  protected getRuntimeContext(options?: GeneratorOptions): RuntimeContextSpec {
    const context = options?.runtimeContext ?? this.manifest.runtimeContext;
    if (!context) {
      throw new CapabilityError(`Generation requires a runtime context for ${this.framework}/${this.language}.`, {
        framework: this.framework,
        language: this.language,
      });
    }
    return context;
  }

  protected getRawValue(val?: string | number | boolean | null | SecretRef): string {
    if (val === undefined || val === null) return '';
    if (typeof val === 'object' && 'kind' in val && val.kind === 'secret') {
      return `\${${val.key}}`;
    }
    return String(val);
  }

  protected getRobotValue(val?: string | number | boolean | null | SecretRef): string {
    if (val === undefined) return '';
    if (val === null) return 'None';
    if (typeof val === 'object' && 'kind' in val && val.kind === 'secret') return `%{${val.key}}`;
    return String(val);
  }

  protected getAssertionExpected(action: ActionIR): string | number | boolean | null | SecretRef | undefined {
    return action.assertion?.expected ?? action.expectedValue ?? action.value;
  }

  protected getAssertionOperator(action: ActionIR): string {
    return action.assertion?.operator ?? 'equals';
  }

  protected requireAssertionOperator(action: ActionIR, supported: readonly string[]): string {
    const operator = this.getAssertionOperator(action);
    if (!supported.includes(operator)) {
      throw new CapabilityError(
        `Assertion operator '${operator}' is not implemented by ${this.framework}/${this.language} for action '${action.action}'.`,
        { framework: this.framework, language: this.language, action: action.action, operator, supported },
      );
    }
    return operator;
  }

  protected getWebKeyValue(val?: string | SecretRef): string {
    const raw = this.getRawValue(val).trim();
    const normalized = raw.toUpperCase().replace(/[\s-]/gu, '');
    const aliases: Record<string, string> = {
      ENTER: 'Enter',
      RETURN: 'Enter',
      TAB: 'Tab',
      ESC: 'Escape',
      ESCAPE: 'Escape',
      BACKSPACE: 'Backspace',
      DELETE: 'Delete',
      DEL: 'Delete',
      SPACE: ' ',
      ARROWUP: 'ArrowUp',
      ARROWDOWN: 'ArrowDown',
      ARROWLEFT: 'ArrowLeft',
      ARROWRIGHT: 'ArrowRight',
      HOME: 'Home',
      END: 'End',
      PAGEUP: 'PageUp',
      PAGEDOWN: 'PageDown',
      CTRL: 'Control',
      CONTROL: 'Control',
      SHIFT: 'Shift',
      ALT: 'Alt',
      META: 'Meta',
    };
    if (aliases[normalized]) return aliases[normalized];
    if ([...raw].length === 1) return raw;
    throw new CapabilityError(`Unsupported web key '${raw}'.`, {
      framework: this.framework,
      language: this.language,
      value: raw,
    });
  }

  protected getSeleniumKeyValue(val?: string | SecretRef): string {
    const webKey = this.getWebKeyValue(val);
    const aliases: Record<string, string> = {
      Enter: 'ENTER',
      Tab: 'TAB',
      Escape: 'ESCAPE',
      Backspace: 'BACK_SPACE',
      Delete: 'DELETE',
      ' ': 'SPACE',
      ArrowUp: 'ARROW_UP',
      ArrowDown: 'ARROW_DOWN',
      ArrowLeft: 'ARROW_LEFT',
      ArrowRight: 'ARROW_RIGHT',
      Home: 'HOME',
      End: 'END',
      PageUp: 'PAGE_UP',
      PageDown: 'PAGE_DOWN',
      Control: 'CONTROL',
      Shift: 'SHIFT',
      Alt: 'ALT',
      Meta: 'META',
    };
    return aliases[webKey] ?? webKey;
  }

  protected getCypressKeyValue(val?: string | SecretRef): string {
    const webKey = this.getWebKeyValue(val);
    const aliases: Record<string, string> = {
      Enter: 'enter',
      Tab: 'tab',
      Escape: 'esc',
      Backspace: 'backspace',
      Delete: 'del',
      ' ': 'space',
      ArrowUp: 'upArrow',
      ArrowDown: 'downArrow',
      ArrowLeft: 'leftArrow',
      ArrowRight: 'rightArrow',
      Home: 'home',
      End: 'end',
      PageUp: 'pageup',
      PageDown: 'pagedown',
      Control: 'ctrl',
      Shift: 'shift',
      Alt: 'alt',
      Meta: 'meta',
    };
    return aliases[webKey] ?? webKey;
  }

  protected getJsValue(val?: string | number | boolean | null | SecretRef): string {
    if (val === undefined) return "''";
    if (val === null) return 'null';
    if (typeof val === 'object' && 'kind' in val && val.kind === 'secret') {
      return `process.env[${JSON.stringify(val.key)}] ?? ''`;
    }
    return JSON.stringify(val);
  }

  protected getCypressValue(val?: string | number | boolean | null | SecretRef): string {
    if (val === undefined) return "''";
    if (val === null) return 'null';
    if (typeof val === 'object' && 'kind' in val && val.kind === 'secret') {
      return `Cypress.env(${JSON.stringify(val.key)})`;
    }
    return JSON.stringify(val);
  }

  protected getPythonValue(val?: string | number | boolean | null | SecretRef): string {
    if (val === undefined) return "''";
    if (val === null) return 'None';
    if (typeof val === 'object' && 'kind' in val && val.kind === 'secret') {
      return `os.getenv(${JSON.stringify(val.key)}, '')`;
    }
    if (typeof val === 'boolean') return val ? 'True' : 'False';
    return JSON.stringify(val);
  }

  protected getJavaValue(val?: string | number | boolean | null | SecretRef): string {
    if (val === undefined) return '""';
    if (val === null) return 'null';
    if (typeof val === 'object' && 'kind' in val && val.kind === 'secret') {
      return `System.getenv(${JSON.stringify(val.key)})`;
    }
    return JSON.stringify(val);
  }

  protected getJsRecord(values: Record<string, string | SecretRef> = {}): string {
    return `{ ${Object.entries(values)
      .map(([key, value]) => `${JSON.stringify(key)}: ${this.getJsValue(value)}`)
      .join(', ')} }`;
  }

  protected getPythonRecord(values: Record<string, string | SecretRef> = {}): string {
    return `{ ${Object.entries(values)
      .map(([key, value]) => `${JSON.stringify(key)}: ${this.getPythonValue(value)}`)
      .join(', ')} }`;
  }

  protected getJavaHeaderLines(values: Record<string, string | SecretRef> = {}): string[] {
    return Object.entries(values).map(
      ([key, value]) => `            .header(${JSON.stringify(key)}, ${this.getJavaValue(value)})`,
    );
  }

  protected getJavaQueryLines(values: Record<string, string | SecretRef> = {}): string[] {
    return Object.entries(values).map(
      ([key, value]) => `            .queryParam(${JSON.stringify(key)}, ${this.getJavaValue(value)})`,
    );
  }

  protected getFileExtension(): string {
    switch (this.language) {
      case 'typescript':
        return 'ts';
      case 'javascript':
        return 'js';
      case 'python':
        return 'py';
      case 'java':
        return 'java';
      case 'kotlin':
        return 'kt';
      case 'robot':
        return 'robot';
      case 'yaml':
        return 'yaml';
      default:
        return 'txt';
    }
  }
}
