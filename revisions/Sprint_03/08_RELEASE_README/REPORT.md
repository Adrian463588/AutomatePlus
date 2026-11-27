# R08 Windows portable release

Changed `package-portable-release.mjs`, `verify-release-manifest.mjs`, the launcher, manifests, README, and release notes. Candidate v1.8.0 does not replace the published v1.7.1 preview. The candidate builder requires a reviewed clean source revision. The MCP entrypoint is packaged and requires locally installed Node.js 22 or later. WebView2 is required by the native app.

The portable verifier checks every extracted file, the build receipt SHA-256, and parity of the standalone BAT and EXE with the ZIP. The bootstrap verifier remains a separate gate for the absent offline WebView2 installer and bootstrap artifacts. Candidate details are recorded after packaging.
