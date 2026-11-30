# Sprint 3.2 Web execution matrix

The previous public-site evidence comes from [R10](../10_REAL_WEB_MCP/MATRIX.md). A runtime cell marked Verified includes an actual assertion. The final column tracks the Windows desktop separately.

| Framework | Language | Generated | Syntax | Standalone SauceDemo | Standalone DemoQA | Standalone OrangeHRM | Native Windows |
|---|---|---|---|---|---|---|---|
| Playwright | TypeScript | Verified | Verified | Verified R10 | Verified R10 | Verified R10 | Verified fixture, SauceDemo and DemoQA. OrangeHRM Failed |
| Playwright | JavaScript | Verified | Verified | Verified R10 | Verified R10 | Verified R10 | Verified headed fixture, 4/4 actions |
| Playwright | Python | Verified | Verified | Verified R10 | Verified R10 | Verified R10 | Blocked |
| Playwright | Java | Verified | Verified Maven compile | Verified R11 | NeedsReview | NeedsReview | Blocked |
| Cypress | TypeScript | Verified | Verified | Verified R10 | Verified R10 | Verified R10 | Blocked |
| Cypress | JavaScript | Verified | Verified | Verified R10 | Verified R10 | Verified R10 | Blocked |
| Puppeteer | TypeScript | Verified | Verified | Verified R10 | Verified R10 | Verified R10 | Blocked |
| Puppeteer | JavaScript | Verified | Verified | Verified R10 | Verified R10 | Verified R10 | Blocked |
| Selenium | TypeScript | Verified | Verified | Verified R11 | Failed | Failed | Blocked |
| Selenium | JavaScript | Verified | Verified | Verified R11 | Failed | Failed | Blocked |
| Selenium | Python | Verified | Verified | Verified R11 | Failed | Failed | Blocked |
| Selenium | Java | Verified | Verified Maven compile | Verified R11 | NeedsReview | NeedsReview | Blocked |
| Robot Framework | Robot | Verified | Verified dry run | Verified R11 | Failed | Verified R11 | Blocked |

R11 separates the compiled or parsed source, execution of the actual framework and the observed assertion. SauceDemo covers the new combinations with one positive login and inventory title assertion per combination. Robot Framework also asserted the OrangeHRM dashboard. The new DemoQA and Selenium OrangeHRM runs stopped at WebDriver navigation or element timeouts.

The two Java projects ran in offline Maven using the isolated Surefire 3.5.2 and JUnit cache. Each reported one test, zero failures, zero errors and zero skipped. Maven Central returned 404 for the old Playwright Java 1.49.1 coordinate. The generator now pins the published Java 1.49.0 artifact and uses explicitly selected local Chrome when supplied. The Java Selenium run emitted a CDP-version warning and used standard WebDriver commands successfully. The native runner has supported adapters for two Playwright languages. Selenium and Robot Framework used the matching ChromeDriver through their own standalone commands.

Generated BDD uses the existing Behave lane. Native BDD has no verified adapter in this increment.
