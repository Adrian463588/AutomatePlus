# AutomatePlus

## Download Windows x64

**[Download paket portable v1.7.1 (ZIP)](https://github.com/Adrian463588/AutomatePlus/releases/download/v1.7.1/AutomatePlus-v1.7.1-windows-x64.zip)**
· [Download AutomatePlus.exe](https://github.com/Adrian463588/AutomatePlus/releases/download/v1.7.1/AutomatePlus.exe)
· [SHA-256](https://github.com/Adrian463588/AutomatePlus/releases/download/v1.7.1/SHA256SUMS.txt)
· [GitHub Releases](https://github.com/Adrian463588/AutomatePlus/releases)

1. Jalankan `Get-FileHash -Algorithm SHA256 -LiteralPath '.\AutomatePlus-v1.7.1-windows-x64.zip'` dan cocokkan hasilnya dengan `SHA256SUMS.txt`.
2. Ekstrak seluruh ZIP ke folder lokal yang dapat ditulis.
3. Klik dua kali `Run-AutomatePlus.bat` dari folder hasil ekstraksi.

Gunakan ZIP untuk pemasangan baru agar launcher dan resource ikut tersedia. Unduhan
`AutomatePlus.exe` disediakan sebagai biner aplikasi untuk folder `release` di dalam paket dengan versi yang sama.
Portable preview ini unsigned dan memerlukan Windows 10/11 x64 serta Microsoft Edge
WebView2 Runtime. Pertahankan proteksi Windows saat memeriksa unduhan.

Dibuat oleh **Adrian Syah Abidin**.

Workbench desktop Windows untuk SDET: susun SessionIR, pilih framework/bahasa,
dan ekspor project automation Web, Android atau API. Native host memakai
**Tauri 2 + Rust**; renderer, generator dan sidecar memakai **TypeScript**.
Control plane lokal tanpa cloud, telemetry atau download otomatis.

Kontrak desktop Sprint 3.2 dan hasil pengujiannya tersedia di [spesifikasi Web/k6](specs/native-web-k6-workbench.md) dan [laporan R11](revisions/Sprint_03/11_NATIVE_WEB_K6_UIUX/REPORT.md).

## Alur penggunaan

1. **Workspace → Create project**: isi nama dan pilih folder dengan dialog Windows.
   Browser migration mode hanya menerima path manual, tanpa akses filesystem native.
2. **Create session**: pilih Web, Android atau API; tidak ada project/target bawaan.
3. **Recorder/editor**: masukkan target nyata dan susun action/locator/assertion.
   Recorder hanya tersedia ketika native recorder serta runtime-nya siap.
4. **Generated code**: pilih framework, bahasa dan file; Copy/Export memakai hasil
   generator dari session tersebut, bukan template target simulasi.
   Untuk API, **Save request** menyimpan request dan assertion secara lokal. **Run
   session** menguji assertion, dan **Test Results** menampilkan hasil serta riwayat.
5. **Runtime Manager**: scan, verify dan health-check dependency lokal. Download
   hanya setelah root dipilih, metadata resmi lengkap, license diterima dan mode
   online onboarding diaktifkan secara eksplisit.
6. **Device Farm**: pilih device ADB authorized. Eksekusi membutuhkan package/activity
   nyata dan Appium/UiAutomator2 serta runtime lain yang sudah diverifikasi.

Generator mencakup **27 kombinasi**: 13 Web, 9 Android, 5 API. Validasi parser/unit
bukan bukti semua generated project telah berjalan pada target fisik. Locator
ranked/self-healing hanya menggunakan kandidat yang benar-benar tercatat, dibatasi
jumlah retry, dan tidak mengubah kegagalan menjadi pass.

## Sprint 3 dan MCP lokal

Rilis publik tetap v1.7.1. Catatan kandidat lokal v1.8.0 dan setiap gate tersedia
di [indeks Sprint 3](revisions/Sprint_03/00_INDEX.md).

1. Jalankan aplikasi Windows, buat atau pilih session yang ingin dibagikan.
2. Buka **MCP Integration** dan pilih **Enable agent access**.
3. Salin konfigurasi ke client MCP lokal. Paket portable memuat
   `scripts/mcp-server.mjs` dan client memerlukan Node.js 22 atau lebih baru.
4. Gunakan **Session ID** pada layar sebagai `session_id` untuk generator, atau
   `task_id` untuk `run_automation_task`. Biarkan **MCP Integration** terbuka.

Generator memakai SessionIR yang tersimpan. Agent API dibatasi pada request
GET/HEAD tersimpan ke satu fixture loopback. Live inspection, Web replay dan
k6 dalam aplikasi menampilkan Blocked saat executor terverifikasi belum tersedia.
Farm membutuhkan pack, target, dan perangkat authorized. Pilih **Revoke access**
atau pindah layar untuk menutup koneksi. Konfigurasi berisi token sesi lokal.

Ekspor Playwright Python memuat test pytest dan skenario Behave. Jalankan
`python -m behave --junit` dari proyek hasil ekspor setelah dependensi dan browser
tersedia lokal. Profil uji website demo memerlukan `AUTOMATEPLUS_ONLINE_E2E=1`.
[Bukti kelanjutan Sprint 3](revisions/Sprint_03/10_REAL_WEB_MCP/REPORT.md)

## Live preview

Gambar berikut adalah render aktual browser migration UI; bukan native/device evidence.

![Workbench desktop](revisions/Sprint_03/02_UI_UX/after/workbench-desktop.png)

![Runtime Manager](revisions/Sprint_03/02_UI_UX/after/runtime-desktop.png)

[Preview mobile 390px](revisions/Sprint_03/02_UI_UX/after/workbench-mobile.png)

## Offline, runtime dan batas acceptance

Aplikasi, persistence dan control plane berjalan lokal. Akses website/API publik
memerlukan jaringan ke target ketika user memulai tes; itu bukan layanan cloud
AutomatePlus. Jangan menyamakan offline host dengan website eksternal yang offline.

Runtime Manager memakai catalog lokal. SHA-256, license, arsitektur, executable
allowlist dan health command harus valid sebelum pack diterima. Metadata unresolved
menjadi `NeedsReview`; tidak ada silent install/fallback. Online onboarding hanya
melalui aksi user dengan `AUTOMATEPLUS_RUNTIME_DOWNLOAD=1`.

Status UI/component, native build, runtime-pack readiness, online target dan physical
Android dipisahkan di [spec dan evidence v1.7.1](specs/uiux-workbench-release-1.7.1.md).
Paket runtime yang belum lengkap bukan fabricated success. Tidak ada uninstall,
reset atau penghapusan data device sebagai acceptance workaround.

## Launcher dan pengembangan

Satu entrypoint resmi: `Run-AutomatePlus.bat`.

```powershell
.\Run-AutomatePlus.bat
.\Run-AutomatePlus.bat --help
# Perintah berikut membutuhkan source checkout dan toolchain lokal:
.\Run-AutomatePlus.bat --doctor
.\Run-AutomatePlus.bat --build-dev
.\Run-AutomatePlus.bat --browser --no-open --port=5173
```

Default membuka EXE native; tidak fallback ke browser. Exit code: `0` normal,
`1` gagal, `2` prerequisite/argumen blocked. Launcher tidak download atau install.

Source: `backend/` Rust/Tauri, `frontend/` React/TypeScript + sidecar/packages,
`scripts/` gates dan packaging. `PRD.md`, `DESIGN.md`, `AGENTS.md`, `specs/`
adalah kontrak aktif. `reference/` dan `docs/` adalah research read-only.

```powershell
npm ci --offline
npm run lint
npm run format:check
npm run typecheck
npm test
npm run build
npm run verify:ui-contract
npm run verify:anti-slop
npm run verify:authenticity
npm run verify:memory-bounds
npm run native:check
npm run native:build
```

`npm run verify:ui-browser -- --mcp-server=<installed-playwright-mcp-cli>` menjalankan
BDD browser lokal melalui Playwright MCP yang **sudah terpasang**, tanpa auto-install.
DevTools memakai `--server-kind=devtools` dan CLI MCP lokal. Gate Cargo offline
menguji cache reproducible, bukan melarang provisioning development eksplisit.

## Riwayat versi

| Versi | Distribusi |
|---|---|
| [v1.7.1](https://github.com/Adrian463588/AutomatePlus/releases/tag/v1.7.1) | Windows portable preview, ZIP + checksum; UI/regression fixes |
| [v1.7.0](https://github.com/Adrian463588/AutomatePlus/releases/tag/v1.7.0) | Snapshot source historis; tidak ada binary aplikasi |

Hanya asset yang benar-benar dipublikasikan yang disebut tersedia. [MIT License](LICENSE).
