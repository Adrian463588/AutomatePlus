# AutomatePlus releases

## Published Windows preview

v1.7.1 is the published unsigned Windows x64 portable preview. Verify SHA-256, extract the entire ZIP, and run `Run-AutomatePlus.bat`. The separate EXE is available for use with the matching release files. Windows 10/11 x64 and Microsoft Edge WebView2 Runtime are required. [Portable ZIP](https://github.com/Adrian463588/AutomatePlus/releases/download/v1.7.1/AutomatePlus-v1.7.1-windows-x64.zip) · [AutomatePlus.exe](https://github.com/Adrian463588/AutomatePlus/releases/download/v1.7.1/AutomatePlus.exe) · [Checksums](https://github.com/Adrian463588/AutomatePlus/releases/download/v1.7.1/SHA256SUMS.txt) · [Release notes](https://github.com/Adrian463588/AutomatePlus/releases/tag/v1.7.1)

v1.7.0 is historical source. [Version history](https://github.com/Adrian463588/AutomatePlus/releases)

## Sprint 3 Windows candidate

v1.8.0 is an unsigned candidate. The portable workflow produces an EXE, launcher, ZIP, file manifest, and SHA-256 checksums. It packages the MCP stdio entrypoint. Local Node.js 22 or later is required for MCP. The public release gate still includes inherited Rust dependency advisory review and independent clean-host acceptance.

Release files and verification status are recorded in the [Sprint 3 index](revisions/Sprint_03/00_INDEX.md) and [R11 acceptance report](revisions/Sprint_03/11_NATIVE_WEB_K6_UIUX/REPORT.md).

The continuation branch has separate [Web and MCP acceptance evidence](revisions/Sprint_03/10_REAL_WEB_MCP/REPORT.md). The existing portable candidate receipt identifies its own build revision.
