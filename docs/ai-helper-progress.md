# AI study helper

- [x] a. Find verses search on Search page (keyword/meaning, all devices, offline, no AI model)
- [ ] b. AI Ask & Prayer tabs with WebGPU tiers (Gemini Nano, then Qwen3 4B / 1.7B / 0.6B), consent prompt showing download size, WASM CPU fallback
  - [x] b1 hidden Ask/Prayer page with tier detection, consent prompt, search-only + Scripture-prayer fallback (ask.html: noindex, not in menus or sitemap, connects only to this site)
  - [x] b2a Gemini Nano (Chrome built-in Prompt API: `LanguageModel`, with `ai.languageModel` as a fallback check). After the reader accepts the consent prompt, the page creates the on-device session, handles availability `unavailable` / `downloadable` / `downloading` / `available`, shows download progress, lets the reader cancel, and runs a smoke prompt so it can show "On-device AI ready". Any failure falls back to search-only and Scripture prayer. Nothing typed leaves the device. ask.html stays hidden. It is not in the service-worker precache, so the cache version is unchanged.
  - [ ] b2b WebGPU Qwen3 4B / 1.7B / 0.6B after consent
  - [ ] b2c WASM CPU fallback
  - [ ] b2d CSP update and self-hosting for those model files, plus cache and remove-model control
  - [ ] b3 grounded answers and AI prayers: answer only from retrieved verses with verse links, prayers end with the required closing, crisis/safety guardrails
  - [ ] b4 real-device testing (iPhone, Android, Windows, Mac, Linux), memory/crash fallback to search-only, then check off b
- [ ] c. Prompt tuning + topic synonyms verified against a test set
- [ ] d. AI sections in Terms & Privacy + How to Use page, published together with AI go-live
