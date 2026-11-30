# PRD_SPRINT_03_REAL_WEB_AUTOMATION_MCP_VALIDATION

## 1. Project information

| Attribute | Description |
|---|---|
| Project | AutomatePlus |
| Sprint | Sprint 03 – Continued |
| Candidate version | v1.8.0 |
| Title | Real Web Automation, BDD Generator & Agentic AI MCP Validation |
| Platform | Windows 10/11 x64 |
| Desktop host | Tauri 2 + Rust |
| Frontend | React + TypeScript |
| Development | Spec-Driven Development + Superpowers |
| Architecture | Existing Modular Clean Architecture |
| Operating model | Local-first, offline control plane |
| Priority | Critical |

## 2. Background

AutomatePlus memiliki fitur visual automation workbench, canonical Automation IR, multi-framework code generator, native runner, dan MCP server.

Namun, keberhasilan menghasilkan automation script atau menampilkan hasil pada migration shell belum membuktikan bahwa proses live browser recording, replay, framework execution, dan agent-driven automation telah berjalan secara end-to-end.

Sprint ini bertujuan menutup acceptance gap tersebut melalui pengujian terhadap website demo nyata dan native desktop runtime.

## 3. Objectives

1. Memastikan live browser recording berjalan menggunakan browser nyata.
2. Menghasilkan automation transcript secara otomatis dari interaksi pengguna.
3. Menghasilkan automation script yang lengkap dan executable.
4. Menghasilkan BDD Gherkin beserta executable step definitions.
5. Menjalankan automation melalui native framework runner.
6. Memastikan hasil pengujian berdasarkan assertion dan bukti nyata.
7. Memastikan MCP dapat digunakan Claude Code, Codex, dan Google Antigravity.
8. Mempertahankan seluruh fitur dan arsitektur existing.

## 4. Development principles

- KISS dan YAGNI.
- DRY dan SOLID.
- Minimal diff dan backward compatibility.
- Spec-Driven Development menggunakan OpenSpec atau Spec Kit existing.
- Superpowers untuk systematic debugging, TDD, review, dan verification.
- SessionIR/ActionIR v2 sebagai canonical source of truth.
- Native IPC protocol 1.0 tetap kompatibel.
- Rust sebagai privileged execution boundary.
- TypeScript sebagai automation semantics, recorder adapter, dan generator.
- Tidak ada fake runner, fabricated evidence, atau silent fallback.

## 5. Functional requirements

### FR-S3-01 — Live Web Browser Recorder

Priority: P0

Audit dan implementasikan live recorder menggunakan PlaywrightCdpBrowserTransport existing atau adapter kompatibel yang benar-benar terhubung ke browser lokal.

User flow:

1. Create Project.
2. Create Web Session.
3. Input target URL.
4. Verify Runtime.
5. Start Recording.
6. Browser nyata terbuka.
7. Pengguna melakukan interaksi.
8. Interaksi otomatis masuk Action Timeline.
9. Stop Recording.
10. Save Session.

Recorder harus menangkap, sesuai capability yang didukung:

- Navigation dan redirect.
- Click dan double-click.
- Fill, clear, dan keyboard input.
- Checkbox dan radio button.
- Select/dropdown.
- Scroll dan hover.
- Drag and drop.
- Tabs, popup, dan iframe.
- File upload dan download.
- Explicit assertions.
- Browser dialogs.

Typing dan scrolling yang berulang harus dinormalisasi tanpa menghilangkan aksi yang memiliki makna berbeda.

Recorder tidak boleh menggunakan simulasi DOM website di dalam workbench.

### FR-S3-02 — Auto Transcript Generator

Priority: P0

Setiap interaksi yang berhasil direkam otomatis menghasilkan transcript terstruktur berdasarkan ActionIR.

Transcript memuat:

- Action ID dan urutan.
- Action type.
- Target URL dan page/frame context.
- Element metadata.
- Primary locator dan fallback candidates.
- Input value atau secret reference.
- Deskripsi langkah.
- Explicit expected result jika ditambahkan pengguna.

Fitur editing:

- Add action.
- Edit action.
- Delete action.
- Reorder action.
- Enable/disable action.
- Parameterization.
- Add assertion.
- Save/reopen session.

Transcript, IR, BDD, dan generated code harus tetap sinkron.

Dilarang menciptakan expected result hanya berdasarkan fakta bahwa recorder berhasil melakukan klik. Assertion harus memiliki maksud pengujian yang eksplisit.

### FR-S3-03 — Multi-Framework Test Generator

Priority: P0

Audit seluruh 13 kombinasi Web generator yang terdaftar pada capability manifest.

Framework existing:

- Playwright.
- Cypress.
- Selenium.
- Puppeteer.
- Robot Framework.

Pertahankan kombinasi bahasa yang sudah didukung. Jangan menambahkan kombinasi yang tidak memiliki implementation contract.

Setiap generated project wajib memiliki:

- Source code lengkap.
- Dependency manifest sesuai framework.
- Runtime configuration.
- Test entrypoint.
- Test data atau variable references.
- Assertions.
- Setup dan teardown.
- README cara menjalankan.
- Reporting configuration sesuai capability.
- Locator metadata.

Generated project harus runnable secara standalone menggunakan verified local runtime.

Dilarang:

- Fake imports.
- TODO sebagai pengganti implementasi.
- Empty test cases.
- Unconditional assertions.
- Hardcoded secret.
- Implicit dependency download.
- Klaim executable hanya berdasarkan syntax parsing.

### FR-S3-04 — Automatic BDD Gherkin Generator

Priority: P0

Tambahkan atau perbaiki BDD generator sebagai projection dari canonical SessionIR.

Output:

- Feature file.
- Scenario.
- Given/When/Then.
- Scenario Outline dan Examples jika diperlukan.
- Tags.
- Executable step definitions.
- Framework configuration.
- Traceability ke ActionID.

BDD generation tidak boleh membuat sumber kebenaran kedua yang terpisah dari SessionIR.

Gunakan Cucumber atau adapter BDD yang kompatibel dengan framework/language existing.

Tidak semua framework harus dipaksakan menggunakan adapter BDD yang sama. Capability manifest harus menjelaskan kombinasi BDD yang benar-benar executable.

Acceptance:

- Feature file lolos Gherkin parser.
- Tidak ada undefined atau ambiguous steps.
- Step definitions terhubung dengan automation implementation.
- Assertions pada Then benar-benar dijalankan.
- Failing assertion menghasilkan failed test.

### FR-S3-05 — Native Auto Runner

Priority: P0

Implementasikan atau perbaiki native execution agar generated automation benar-benar dijalankan oleh framework yang dipilih.

Run modes:

- Run Session.
- Run Selected Steps dengan prerequisite yang jelas.
- Run Generated Project.
- Run BDD Scenario.
- Headed Mode.
- Headless Mode.
- Bounded Loop Run.
- Stop/Cancel.

Playwright session yang digunakan untuk recording tidak boleh dianggap sebagai bukti keberhasilan Cypress, Selenium, Puppeteer, atau Robot Framework.

Setiap framework harus mempunyai bukti eksekusinya sendiri.

Rust native host bertanggung jawab terhadap:

- Verified runtime resolution.
- Executable allowlist.
- Argument validation.
- Process lifecycle.
- Timeout.
- Cancellation.
- Process-tree cleanup.
- Resource release.
- Evidence persistence.

### FR-S3-06 — Smart Locator & Self-Healing

Priority: P0

Gunakan selector engine existing.

Locator dipilih berdasarkan kualitas evidence dan kemampuan framework, antara lain:

- Test ID atau stable element ID.
- Accessibility role dan name.
- Label.
- Stable visible text.
- Stable CSS selector.
- XPath sebagai fallback.

Pertahankan ranking contract existing dan gunakan locator policy yang sesuai dengan setiap framework.

Self-healing:

1. Jalankan primary locator.
2. Jika gagal, evaluasi recorded fallback candidate.
3. Pastikan candidate unik dan memiliki semantic equivalence.
4. Jalankan aksi nyata dengan retry terbatas.
5. Simpan resolved locator dan healing evidence.

Self-healing tidak boleh mengubah expected result, memilih elemen ambigu, atau menyembunyikan assertion failure.

### FR-S3-07 — Test Results & Execution Evidence

Priority: P0

Setiap run menghasilkan:

- Run ID.
- Session ID dan revision/hash.
- Framework dan language.
- Runtime/browser version.
- Target URL.
- Start/end timestamp.
- Measured duration.
- Step-by-step result.
- Assertion result.
- Locator resolution.
- Exit code.
- Error details.
- Artifact references.

Status:

- Passed.
- Failed.
- Blocked.
- Cancelled.
- Skipped.
- NeedsReview jika evidence belum mencukupi.

Screenshot, trace, video, JUnit XML, HTML report, dan framework report digunakan sesuai capability yang tersedia.

Evidence besar disimpan sebagai hashed files di workspace, bukan embedded blob pada SessionIR.

### FR-S3-08 — MCP Server & Agent Bridge

Priority: P0

Audit MCP server existing:

- scripts/mcp-server.mjs
- frontend/src/services/mcpBridge.ts
- Native IPC bridge.
- MCP Integration UI.

Pertahankan local stdio transport, session-scoped grant, token protection, dan compatibility dengan contract existing.

Verifikasi seluruh standard tools:

1. generate_runnable_test_script
2. run_automation_task
3. inspect_element_context
4. test_web_page
5. run_load_test

Pertahankan enam legacy aliases.

Prioritas Sprint 3 adalah memastikan Web inspection, generation, dan execution bekerja nyata.

run_load_test, Android, dan Phone Farm tetap mengikuti capability gate existing.

MCP harus menggunakan generator dan native runner yang sama dengan desktop. Jangan membuat MCP-specific simulated executor.

Jika diperlukan untuk agent-driven recording dan dynamic step authoring, tambahkan secara additive setelah proposal disetujui:

- start_web_recording
- perform_web_action
- stop_web_recording

Tool baru harus memakai saved session yang diotorisasi, ActionIR existing, target allowlist, validated action enum, dan native browser boundary.

Tidak mengizinkan arbitrary shell execution atau arbitrary JavaScript injection.

### FR-S3-09 — Agentic AI Compatibility

Priority: P0

Validasi actual MCP client integration pada:

- Claude Code.
- OpenAI Codex.
- Google Antigravity.

MCP Integration menyediakan:

- Client configuration.
- Copy configuration.
- Connection status.
- Protocol version.
- Available tools.
- Authorized session ID.
- Runtime readiness.
- Enable agent access.
- Revoke access.
- Troubleshooting.

Uji dari masing-masing client:

1. Connect.
2. Initialize.
3. Discover tools.
4. Inspect authorized session.
5. Inspect real Web elements.
6. Generate automation project.
7. Run saved automation session.
8. Retrieve real execution evidence.
9. Cancel atau revoke.

Tidak boleh menganggap MCP berhasil hanya karena tools/list mengembalikan daftar tools.

Minimal satu real Web automation run harus dijalankan melalui setiap client untuk mendapatkan status Client Verified.

### FR-S3-10 — Security & Offline-First

Priority: P0

- Control plane tetap lokal.
- Internet hanya digunakan untuk explicit authorized target E2E.
- Tidak ada telemetry atau cloud orchestration baru.
- Dependency provisioning terpisah dari execution.
- Tidak ada download otomatis saat run.
- MCP bridge hanya menggunakan local stdio dan authenticated loopback.
- Session grant terbatas pada session, revision, dan authorized target.
- Perubahan session memerlukan grant baru sesuai contract.
- Secret masking pada transcript, source, logs, screenshots, dan MCP output.
- Validasi redirect, popup, dan top-level origin.
- Blokir akses jaringan lokal/sensitif yang tidak diotorisasi.
- Canonical workspace path dan artifact path validation.
- Batasi request size, response size, retries, duration, dan concurrent jobs.
- Perlakukan DOM, HTML, dan teks website sebagai untrusted data, bukan instruksi agent.
- Revoke access harus membatalkan atau menolak pekerjaan sesuai lifecycle contract.

Selaraskan AGENTS.md dengan PRD.md dan DESIGN.md melalui spec change agar explicit online E2E tidak bertentangan dengan kebijakan offline control plane.

### FR-S3-11 — UI/UX Consistency

Priority: P1

Pertahankan Precision Workbench dan existing design tokens.

Workflow utama:

Record → Transcript → Generate → Run → Results

MCP Integration menggunakan full-width workspace existing.

Tampilkan:

- Real runtime readiness.
- Recording status.
- Action timeline.
- Generated code.
- Gherkin preview.
- Execution log.
- Test report.
- Actionable error/blocked message.

Semua tombol wajib memiliki handler nyata atau disabled reason.

Gunakan existing accessible UI primitives, semantic labels, keyboard navigation, focus restoration, responsive panels, dan minimum 48×48 px interaction targets.

Hindari redesign besar dan AI Slop.

## 6. Real target acceptance matrix

### P0 — SauceDemo

- Positive login.
- Invalid login.
- Locked-out user.
- Product sorting.
- Add/remove product.
- Cart validation.
- Checkout menggunakan dummy data.
- Order confirmation.
- Logout.

### P0 — DemoQA

- Text box form.
- Checkbox.
- Radio button.
- Dropdown.
- Dynamic elements.
- Tabs dan iframe.
- Explicit form assertions.

### P0 — OrangeHRM

- Positive login.
- Invalid login.
- Dashboard validation.
- Employee search.
- Table filtering.
- Logout.

Gunakan read-only operations sejauh memungkinkan karena OrangeHRM adalah shared public demo.

### P1 — Additional coverage

- The Internet: dynamic loading, iframe, alerts, upload.
- TodoMVC: CRUD dan filtering.
- UI Testing Playground: dynamic locator dan delayed rendering.

Public demo yang tidak tersedia harus menghasilkan Blocked dengan evidence. Jangan mengganti live target dengan mocked DOM dan mengklaim live acceptance.

## 7. Mandatory negative testing

- Invalid credential.
- Incorrect expected result.
- Missing element.
- Ambiguous locator.
- Dynamic locator change.
- Unsupported action.
- Invalid framework/language.
- Missing runtime.
- Target unavailable.
- Browser crash.
- Cancelled execution.
- Expired/revoked MCP grant.
- Unauthorized session ID.
- Unauthorized target.
- Malformed MCP payload.
- Workspace path traversal.
- Oversized request/response.
- Secret leakage.
- Process cleanup failure.

## 8. Non-functional requirements

- Native Windows x64 compatibility.
- Local-first operation.
- Deterministic IR serialization dan generation.
- Bounded memory dan process usage.
- Responsive and accessible UI.
- Framework-specific timeout dan retry policy.
- Tidak ada implicit network request saat idle.
- Tidak ada regression pada Android, API Builder, k6, Runtime Manager, dan Device Farm.
- Tidak ada breaking change tanpa migration dan documentation.

## 9. Acceptance metrics

| Metric | Target |
|---|---|
| Web generator coverage | 13/13 audited |
| Generated project validation | Seluruh supported combinations |
| Real framework execution | Seluruh 5 framework |
| Framework/language execution | Seluruh declared executable combinations |
| P0 website coverage | 3/3 |
| MCP standard tool audit | 5/5 |
| MCP alias compatibility | 6/6 |
| Actual MCP client coverage | 3/3 |
| Critical negative cases | 100% expected outcomes |
| Gherkin undefined steps | 0 |
| Fabricated passes | 0 |
| Plaintext secret leakage | 0 |
| Owned process leaks | 0 |
| Regression tests | Seluruh applicable tests |
| Uncaught application errors | 0 |

Lakukan minimal tiga independent replays untuk critical P0 baseline flow dengan fresh browser state.

Jalankan seluruh 13 kombinasi Web pada minimal satu P0 target yang kompatibel, kemudian seluruh lima framework pada tiga website P0 untuk flow yang didukung.

Jangan melakukan load testing terhadap public demo.

## 10. Definition of Done

Sprint dinyatakan selesai apabila:

- Real browser recording berjalan pada native desktop.
- Transcript dibuat dari actual interactions.
- SessionIR tervalidasi dan persisted.
- Automation project lengkap dan executable.
- BDD Gherkin dan step definitions berjalan.
- Real framework runner menghasilkan actual evidence.
- Positive dan negative scenarios menunjukkan expected outcome.
- MCP berhasil menjalankan automation dari tiga agent clients.
- Semua applicable quality gates selesai.
- Tidak ada regression pada fitur existing.
- Semua acceptance P0 terverifikasi.

Jika prerequisite belum tersedia, laporkan Blocked atau NeedsReview. Sprint tidak boleh dinyatakan fully verified selama P0 acceptance masih terbuka.

## 11. Documentation deliverables

Gunakan struktur existing revisions/Sprint_03/ tanpa menimpa evidence sebelumnya.

Tambahkan:

- PRD_SPRINT_03_WEB_AUTOMATION_MCP_VALIDATION.md
- OpenSpec proposal/design/spec/tasks sesuai convention repository.
- BDD acceptance scenarios.
- Web generator execution matrix.
- Real target test report.
- MCP client integration guide.
- Security and regression report.
- Final acceptance checklist.

Perbarui secara konsisten:

- PRD.md
- DESIGN.md
- AGENTS.md
- Relevant specs/
- README.md
- CHANGELOG.md
- RELEASES.md
- revisions/Sprint_03/00_INDEX.md

Pertahankan v1.8.0 sebagai local candidate sampai release gate benar-benar terpenuhi.

## 12. Out of scope

- Migrasi ke framework desktop baru.
- Mengganti canonical IR.
- Cloud browser farm.
- Hosted SaaS backend.
- Mandatory LLM API.
- Automation engine duplikat.
- Unrestricted autonomous browsing.
- CAPTCHA bypass.
- Aggressive public website stress testing.
- Redesign seluruh aplikasi.
