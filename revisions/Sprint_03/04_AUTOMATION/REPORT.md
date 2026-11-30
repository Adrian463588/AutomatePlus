# R04 Authoring and generators

Changed `VisualCanvas.tsx`, `ApiBuilderView.tsx` and `appStore.ts`. Android target editing includes package and launch activity. API requests and assertions can be saved without transmission. Editing the last API request preserves earlier request steps and their assertions. Saved secret references survive editing.

Status **BLOCKED** for full acceptance. The generator gate passed all 27 combinations, with 13 Web, 9 Android, and 5 API exports. Generated-project validation and browser automation coverage are recorded separately from native recorder readiness. Production Web and Android recording require verified executors.

The browser recorder component ran against an actual loopback appointment page in Chrome 158. It captured real hover and click events, ranked five locator strategies, confirmed the resulting DOM status, and generated a seven-file Playwright TypeScript project. [Recorder evidence](tests/web-fixture.json)
