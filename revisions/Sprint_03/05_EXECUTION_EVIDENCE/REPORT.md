# R05 Execution and evidence

Changed `desktopBridge.ts`, `appStore.ts`, `runner-core/src/api-runner.ts`, and `TestResults.tsx`. Seven red tests reproduced false execution results. The replacement path reports Blocked, bounds functional iterations, propagates cancellation, and routes farm replay to the Rust service. API results keep measured response status/duration and local run IDs.

`verify-k6-fixture.mjs` exited 0 on a loopback HTTP target. k6 measured 6 requests, 5.989 requests/s, p95 6.627 ms, and zero errors. [Measured output](tests/k6.json)

Status **BLOCKED** for full desktop execution. ADB observed one authorized Samsung SM-G988B, Android API 33, with com.notifplus installed. Two devices and verified Appium/UiAutomator2/ADB packs are required for physical farm acceptance. Generic native Web replay and desktop k6 remain Blocked.
