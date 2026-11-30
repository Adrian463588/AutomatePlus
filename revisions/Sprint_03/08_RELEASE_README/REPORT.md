# R08 Windows portable release

Changed `package-portable-release.mjs`, `verify-release-manifest.mjs`, the launcher, manifests, README, and release notes. Candidate v1.8.0 does not replace the published v1.7.1 preview. The candidate builder requires a reviewed clean source revision. The MCP entrypoint is packaged and requires locally installed Node.js 22 or later. WebView2 is required by the native app.

The portable verifier checked all 549 files in a fresh Windows extraction, the build receipt SHA-256, and parity of the standalone BAT and EXE with the ZIP. Windows CertUtil independently matched the archive digest. BAT and direct EXE launched from a path containing spaces and an exclamation mark, with a Windows-only PATH for the child process. The app reopened a saved API session and loaded the runtime catalog. The Windows workstation already had WebView2 installed.

The local unsigned candidate is tied to `8a4c97d3a116117a5c8a111832ed05717f9a7111`. Its ZIP is 6,451,682 bytes with SHA-256 `265407b833371c761201d93b8e0929385c3bfdd1fe51c29e3d30e61f4c34db24`. The package includes the native EXE, BAT, MCP entrypoint, catalog, license notices, and manifest. A separate clean Windows machine and the legacy offline bootstrap installer remain open. [Artifact receipt](tests/candidate-receipt.json) · [Checksums](tests/SHA256SUMS.txt) · [Native acceptance](tests/native-acceptance.json)
