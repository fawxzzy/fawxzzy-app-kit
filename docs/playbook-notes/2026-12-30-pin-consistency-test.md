# 2026-12-30 Playbook pin consistency test

- WHAT: `test/playbook-pin-consistency.test.ts` reads the Playbook version, fallback URL and sha256 from `scripts/playbook-runtime.mjs` and from every workflow naming the pin (today `.github/workflows/ci.yml`), and fails naming `file:line` and both values when they differ or when no workflow carries the pin.
- WHY: the weekly digest named the failure mode: a pin changed in only one of the runtime script and the CI workflow makes local verify and CI validate different Playbook builds.
- Rule: the test holds no pin literal, so a re-pin never edits it. `PLAYBOOK_PIN_ROOT` points it at a scratch copy for mutation proofs.
- Not verified: app-kit is not a `repin.cjs` target (repin-targets.json repoOrder lists mazer, fitness, web, atlas), so a re-pin of app-kit is still by hand.
