# Native Web and k6 workbench

The Windows desktop uses IPC 1.0 and canonical SessionIR. Rust owns one workbench operation, runtime verification, Windows Job Object, deadline and workspace receipt. The bundled sidecar runs the existing recorder, generators and k6 runner.

Runtime Manager imports Node.js, Chrome for Testing, its matching ChromeDriver and k6 from their catalog-pinned official ZIPs after license acceptance. Put a detached license beside its ZIP with the same basename and a `.license` extension. Import measures archive, executable and license identity before launching the health command. Subsequent starts use the verified local installation. A verified ChromeDriver supplies the browser-driver prerequisite. Native Selenium and Robot Framework runs also require verified framework adapters and dependency packs.

| Operation | Runtime | Boundary |
|---|---|---|
| Web recording and page inspection | Headed Chrome and existing recorder | HTTP loopback or explicitly authorized demo origin |
| Saved Web replay, generated project and loop | Playwright JavaScript and TypeScript | One to ten runs with fresh contexts and measured ActionID receipts |
| Load workload | Native k6, one saved HTTP request with status checks | Explicit HTTP loopback port, up to ten VUs and 120 seconds |
| Export | Existing generator capability matrix | Export and syntax validation track independently of execution |

The native browser blocks HTTP redirects, cross-origin resource requests and WebSockets. Browser profiles are isolated. Resolved secrets stay out of Playwright receipts. Available environment keys with the `WEB_SECRET_` prefix can supply the matching SessionIR references.

k6 accepts constant VUs, ramping VUs, constant arrival rate, ramping arrival rate, shared iterations and per-VU iterations. The arrival target counts iterations. Measured throughput comes from k6 `http_reqs`. HTTP failure and required status checks determine the real exit status.

The monitor samples bounded k6 JSON points at one-second intervals. Interval charts display measured request rate, mean latency, active VUs and failure rate as data arrives. Final latency percentiles come from the whole-run k6 summary.

## Acceptance

- Given a matching local ZIP and pinned license, when Runtime Manager imports the pack, then it records checksum, health exit code and elapsed time.
- Given a supported authorized Web session, when Playwright executes it, then the receipt includes measured status and duration for each executed ActionID.
- Given a loopback API session, when k6 executes it, then the measured request count matches the independent fixture server count.
- Given an active operation, when the user cancels, then Rust terminates the process tree and reports Cancelled.
- Given a missing pack or an unavailable framework adapter, when the user requests a native run, then the desktop shows a blocker.

See [R11](../revisions/Sprint_03/11_NATIVE_WEB_K6_UIUX/REPORT.md) for validation.
