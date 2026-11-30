# Web generator acceptance matrix

Each runtime cell represents the latest measured standalone run for the generated project on the named P0 profile. The browser observation and native host gates have independent evidence.

| Framework | Language | Generated | Syntax validated | SauceDemo | DemoQA | OrangeHRM |
|---|---|---|---|---|---|---|
| playwright | typescript | Verified | Verified | Verified | Verified | Verified |
| playwright | javascript | Verified | Verified | Verified | Verified | Verified |
| playwright | python | Verified | Verified | Verified | Verified | Verified |
| playwright | java | Verified | NeedsReview | Blocked | Blocked | Blocked |
| cypress | typescript | Verified | Verified | Verified | Verified | Verified |
| cypress | javascript | Verified | Verified | Verified | Verified | Verified |
| puppeteer | typescript | Verified | Verified | Verified | Verified | Verified |
| puppeteer | javascript | Verified | Verified | Verified | Verified | Verified |
| selenium | typescript | Verified | Verified | Blocked | Blocked | Blocked |
| selenium | javascript | Verified | Verified | Blocked | Blocked | Blocked |
| selenium | python | Verified | Verified | Blocked | Blocked | Blocked |
| selenium | java | Verified | NeedsReview | Blocked | Blocked | Blocked |
| robot | robot | Verified | NeedsReview | Blocked | Blocked | Blocked |

The source gate materialized all three P0 scenarios and each declared action contract. It checked JavaScript with Node, TypeScript with transpilation, and Python with its parser. Java and Robot have structural checks. For a runtime Verified cell, the selected framework executed a recorded or authored assertion against the public site. Installed versions are listed in the evidence.

Playwright Python replay counts and individual exit codes are recorded in the command evidence.

## Blocked runtimes

- Playwright Java and Selenium Java stopped in offline Maven with exit 1 because Surefire 3.5.2 was missing.
- Selenium JavaScript, TypeScript and Python need a compatible ChromeDriver. The newest cached driver is major 137 and installed Chrome is major 158.
- Robot Framework is absent from the local Python runtime.

[Measured commands and artifact references](EVIDENCE.json)
