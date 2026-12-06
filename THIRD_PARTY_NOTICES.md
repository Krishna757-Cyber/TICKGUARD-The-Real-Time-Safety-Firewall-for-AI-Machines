# Third-Party Licenses & Notices

TICKGUARD is released under the [MIT License](LICENSE). No GPL, AGPL, or proprietary dependencies are included in the runtime or dashboard bundles, and no third-party trademarks or QNX/BlackBerry logos are bundled.

## Summary of Direct Dependencies

All 357 unique third-party npm packages installed in `node_modules` were audited directly from their package manifests:

| Package | Version | License | Role |
|---|---|---|---|
| `react` | 18.3.1 | MIT | Dashboard UI runtime |
| `react-dom` | 18.3.1 | MIT | Dashboard DOM renderer |
| `react-router-dom` | 6.30.6 | MIT | Client-side route navigation |
| `zustand` | 5.1.0 | MIT | Telemetry state store |
| `framer-motion` | 11.18.2 | MIT | Reduced-motion-aware UI transitions |
| `three` | 0.169.0 | MIT | 3D WebGL corridor rendering (`webgl-constants` transitive dep verified MIT via its `LICENSE` file) |
| `@react-three/fiber` | 8.18.0 | MIT | React renderer for Three.js |
| `@react-three/drei` | 9.122.0 | MIT | Three.js helpers |
| `@react-three/postprocessing` | 2.19.1 | MIT | Post-processing pipeline (`postprocessing@6.39.6` Zlib) |
| `recharts` | 2.15.4 | MIT | Histograms, stacked bars, and chain growth charts |
| `idb` | 8.0.4 | ISC | IndexedDB session persistence |
| `lucide-react` | 0.468.0 | ISC | Vector UI icons |
| `ws` | 8.23.1 | MIT | WebSocket server in `bridge/` |
| `@fontsource/inter` | 5.3.0 | OFL-1.1 | Self-hosted UI font (zero CDN calls) |
| `@fontsource/jetbrains-mono` | 5.3.0 | OFL-1.1 | Self-hosted monospace font (zero CDN calls) |
| `@fontsource/space-grotesk` | 5.3.0 | OFL-1.1 | Self-hosted display font (zero CDN calls) |
| `typescript` | 5.9.3 | Apache-2.0 | Strict TypeScript compiler |
| `vite` / `@vitejs/plugin-react` | 7.3.8 / 4.7.0 | MIT | Bundler & static preview |
| `tailwindcss` / `postcss` / `autoprefixer` | 3.4.19 / 8.5.34 / 10.7.1 | MIT | Styling toolchain |
| `tsx` | 4.23.15 | MIT | Bridge dev runner |
| `vitest` | 3.2.7 | MIT | Unit & bridge integration test runner |
| `@testing-library/react` / `@testing-library/jest-dom` / `jsdom` | 16.3.3 / 6.9.1 / 25.0.1 | MIT | DOM component testing |
| `fake-indexeddb` | 6.2.9 | Apache-2.0 | In-memory IndexedDB mock for unit tests |
| `@playwright/test` | 1.65.2 | Apache-2.0 | Chromium headless/headed e2e verification |

*Note*: Transitive CSS tooling dependency `caniuse-lite@1.0.30001830` (`CC-BY-4.0`) is used at build time only by `autoprefixer` and is not shipped in the runtime bundle.
