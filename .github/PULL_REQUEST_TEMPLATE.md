## Summary

<!-- What changed and why. Link the issue if there is one. -->

## Test evidence

<!-- Paste the command and its tail. Claims without output are not evidence. -->

- [ ] `node mcp/test/smoke.cjs` passes (demo mode, no license)
- [ ] `node mcp/test/selftest.cjs` passes 28/28 **if** I have a kernel + license
- [ ] `python bench/verify.py --cli ... --license ...` passes **if** I changed `bench/`

## Licensing and DCO

- [ ] Every commit has `Signed-off-by` (`git commit -s`); I did not add a CLA.
- [ ] I did not add third-party runtime dependencies (or I updated `NOTICE`).
- [ ] I did not include any `*.lic`, `*.pem`, `*.key`, `REVOKE*`, `.bak`, customer
      drawing/STEP file, or signing tool.
- [ ] `cannot_judge` is still three-valued: not folded into `allow` or `reject`.

## Scope

- [ ] Wrapper / docs / examples / benchmark only (this repository)
- [ ] Requires a kernel change (describe separately; not verifiable by this CI)

## Notes for reviewers

<!-- Anything you could not verify, and why. Write "unverified" instead of claiming a pass. -->
