# Keep build and test stages sequential. Only explicitly attended targets
# may use the desktop. A shell override belongs to individual Node runs.
.NOTPARALLEL:
unexport BROWSY_E2E_APP
.PHONY: build engine test run smoke ui-test startup-test e2e e2e-consent e2e-autofill e2e-store verify install check-installed live bench
build: engine
	@./scripts/build.sh

engine:
	@./scripts/engine.sh

test:
	cargo test --locked
	node --test tests/*.test.mjs

run: build
	open dist/Browsy.app

smoke: build
	node tests/browser.mjs
	node tests/cli.mjs
	codesign --verify --strict --deep dist/Browsy.app

ui-test: build
	./scripts/ui-test.sh
	./scripts/number-keys.sh

startup-test: build
	./scripts/startup-test.sh

e2e: smoke ui-test startup-test
	node tests/e2e/interface.mjs
	node tests/e2e/resize.mjs
	node tests/e2e/upgrade.mjs
	node tests/e2e/discard.mjs
	node tests/e2e/resume.mjs
	node tests/e2e/editor.mjs
	node tests/e2e/privacy.mjs
	node tests/e2e/notifications.mjs
	node tests/e2e/passkeys.mjs
	./scripts/media-test.sh
	node tests/e2e/cookies.mjs
	node tests/e2e/chrome-history.mjs
	./scripts/migration-test.sh

e2e-consent: build
	node tests/e2e/cookies.mjs --interactive

e2e-autofill: build
	./scripts/migration-test.sh --interactive

e2e-store: build
	node tests/e2e/store.mjs --interactive

verify: test e2e
	BROWSY_CHECK_TAB_LAYOUT=1 BROWSY_CHECK_SWITCHES=1 ./scripts/ui-test.sh --bench
	python3 -I -B tests/branding.test.py
	python3 -I -B tests/product-ui.test.py
	python3 -I -B tests/passkeys.test.py
	./scripts/check-bundle.sh
	./tests/launcher.sh
	./tests/install.sh

.PHONY: call-check
call-check:
	node scripts/call-check.mjs

.PHONY: verify-clean
verify-clean:
	./scripts/verify-clean.sh

install: verify
	./scripts/install.sh

check-installed:
	node tests/installed.mjs

.PHONY: playwright
playwright: build
	./scripts/playwright-test.sh

live: playwright
	node tests/live.mjs
	node tests/e2e/extension-live.mjs
	./scripts/site-buttons.sh

bench: build
	xcrun clang -arch arm64 -O2 -Wall -Wextra tests/footprint.c -o .build/footprint
	node tests/performance.mjs
	./scripts/ui-test.sh --bench
	python3 -IB tests/sidebar-views.py

.PHONY: compare compare-sites compare-project compare-compile compare-engines compare-speedometer
compare: build
	./scripts/compare.sh
compare-sites: build
	./scripts/compare.sh sites
compare-project: build
	./scripts/compare.sh project
compare-compile: build
	./scripts/compare.sh compiler
compare-engines: build
	./scripts/compare.sh engines
compare-speedometer: build
	./scripts/compare.sh speedometer

.PHONY: check-update update
check-update:
	node scripts/update.mjs

update:
	node scripts/update.mjs --apply
