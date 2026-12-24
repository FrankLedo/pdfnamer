# Changelog

All notable changes to this project will be documented in this file.

## [2.3.2](https://github.com/FrankLedo/pdfnamer/compare/v2.3.1...v2.3.2) (2026-12-24)


### Bug Fixes

* move duplicates to a folder when the Trash is blocked ([#25](https://github.com/FrankLedo/pdfnamer/issues/25)) ([883d5e3](https://github.com/FrankLedo/pdfnamer/commit/883d5e331632128cc477237d7d0ac73d67ae414f))

## [2.3.1](https://github.com/FrankLedo/pdfnamer/compare/v2.3.0...v2.3.1) (2026-12-24)


### Bug Fixes

* publish with npm trusted publishing ([#23](https://github.com/FrankLedo/pdfnamer/issues/23)) ([f287b0b](https://github.com/FrankLedo/pdfnamer/commit/f287b0b0732147925f2e46d903c743c434e1e167))

## [2.3.0](https://github.com/FrankLedo/pdfnamer/compare/v2.2.1...v2.3.0) (2026-12-24)


### Features

* detect repeat downloads instead of numbering them ([#19](https://github.com/FrankLedo/pdfnamer/issues/19)) ([21598b7](https://github.com/FrankLedo/pdfnamer/commit/21598b7ee191527620763400da9afe0bb1c95e4a))

## [2.2.1](https://github.com/FrankLedo/pdfnamer/compare/v2.2.0...v2.2.1) (2026-12-24)


### Bug Fixes

* wait for downloads to finish before naming them ([#20](https://github.com/FrankLedo/pdfnamer/issues/20)) ([394225b](https://github.com/FrankLedo/pdfnamer/commit/394225bbd1f5331f19f23c473faea2790414fb10))

## [2.2.0](https://github.com/FrankLedo/pdfnamer/compare/v2.1.0...v2.2.0) (2026-09-18)


### Features

* parse bare "Month YYYY" dates as the 1st of that month ([#14](https://github.com/FrankLedo/pdfnamer/issues/14)) ([1bf4261](https://github.com/FrankLedo/pdfnamer/commit/1bf4261c2308c259b46a5eea03ece9fa3de45d32))


### Bug Fixes

* accept ordinal day suffixes in day-first dates ([#16](https://github.com/FrankLedo/pdfnamer/issues/16)) ([065a24f](https://github.com/FrankLedo/pdfnamer/commit/065a24f6f3eaff864384a667692b4cfdedd47526))

## [2.1.0](https://github.com/FrankLedo/pdfnamer/compare/v2.0.0...v2.1.0) (2026-06-30)


### Features

* folder watcher (--install-watcher / --uninstall-watcher) ([#11](https://github.com/FrankLedo/pdfnamer/issues/11)) ([be0c555](https://github.com/FrankLedo/pdfnamer/commit/be0c555ec8b907c76b19648fab257ababf1f512a))

## [2.0.0](https://github.com/FrankLedo/pdfnamer/compare/v1.1.0...v2.0.0) (2026-06-30)


### ⚠ BREAKING CHANGES

* pdfjs-dist@6 requires Node >=22.13.0, so pdfnamer no longer runs on Node 18 or 20. The engines field, CI matrix, publish workflow, and README were aligned to this floor in the prior release; this commit records it as the breaking change it is.

### Features

* add --version / -v flag ([117ef92](https://github.com/FrankLedo/pdfnamer/commit/117ef92aa894b7f0a7c798f1e46e516e1afd571f))
* add --version / -v flag ([321e772](https://github.com/FrankLedo/pdfnamer/commit/321e7721eed796c60f083e14ac28dc283e00d69f))
* drop support for Node 18 and 20 ([aa51f1a](https://github.com/FrankLedo/pdfnamer/commit/aa51f1af7dff676a7dd28e89dd4d795d2cf8c37a))

## [1.1.0](https://github.com/FrankLedo/pdfnamer/compare/v1.0.3...v1.1.0) (2026-06-29)


### Features

* parse day-first date format (DD Mon YYYY) ([2a0264c](https://github.com/FrankLedo/pdfnamer/commit/2a0264c9ce8583281b7ef6f4091d982340533917))
* parse day-first date format (DD Mon YYYY) ([2a0264c](https://github.com/FrankLedo/pdfnamer/commit/2a0264c9ce8583281b7ef6f4091d982340533917))
* parse day-first date format (DD Mon YYYY) ([5656f0a](https://github.com/FrankLedo/pdfnamer/commit/5656f0a12a008a6c2744eddb91cdf52e8487d7f2))

## [1.0.3](https://github.com/FrankLedo/pdfnamer/compare/v1.0.2...v1.0.3) (2026-06-28)


### Bug Fixes

* correct repository URL casing to match GitHub username ([60e6afe](https://github.com/FrankLedo/pdfnamer/commit/60e6afebb62886c596f2d814bb53fd9fca573ef5))

## [1.0.2](https://github.com/FrankLedo/pdfnamer/compare/v1.0.1...v1.0.2) (2026-06-28)


### Bug Fixes

* use npm OIDC Trusted Publishers without registry-url token override ([d28285b](https://github.com/FrankLedo/pdfnamer/commit/d28285b32bb372c41d91acaaa4a6fab102a94fe8))
* use NPM_TOKEN secret for publish authentication ([d2df4bd](https://github.com/FrankLedo/pdfnamer/commit/d2df4bd6b99dc8d22b9e6f364ff5993b0511c854))

## [1.0.1](https://github.com/FrankLedo/pdfnamer/compare/v1.0.0...v1.0.1) (2026-06-28)


### Bug Fixes

* cross-reference Quick Action flag to dedicated setup section ([5653bc2](https://github.com/FrankLedo/pdfnamer/commit/5653bc214d73b47a3501b46fbde5c45bebb24af4))

## 1.0.0 (2026-06-28)


### Features

* add rename_in_place and unmatched_prefix config options ([fc53fbc](https://github.com/FrankLedo/pdfnamer/commit/fc53fbc172defdfe8e0754581e132de5f25d3532))

## [1.0.0] - 2026-06-24

### Added

- Initial release of `pdfnamer`
- PDF text extraction powered by `pdfjs-dist` — no native dependencies required
- Config-driven company matching via `filename_patterns` (filename scan) and `keywords` (PDF text scan)
- Per-company `accounts` mapping (last-four digits → readable alias) and `subjects` mapping (keyword → document type label)
- `noAccountNumber` flag for companies without account numbers
- Configurable `output_path` template with tokens: `{year}`, `{month}`, `{date}`, `{company}`, `{account}`, `{doctype}`
- Configurable `date_format` and `date_labels` for flexible date extraction
- `--dry-run` flag to preview renames without moving files
- `--config <path>` flag to specify a custom config location
- `--init` flag to generate a starter config at `~/.config/pdfnamer/config.json`
- UNMATCHED fallback — unrecognized PDFs are renamed with a text snippet for easy identification
- TypeScript implementation compiled to ES modules
- Node.js 18.3+ requirement
