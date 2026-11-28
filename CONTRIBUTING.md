# Contributing

Thanks for helping. This project uses the **Developer Certificate of Origin
(DCO) 1.1** — there is no CLA.

## Sign-off is required

Every commit must carry a `Signed-off-by` line:

```bash
git commit -s -m "mcp: fix timeout handling"
# Signed-off-by: Your Name <you@example.com>
```

The sign-off certifies the DCO 1.1:
<https://developercertificate.org/>. Use your real name and a reachable email.
By signing off you confirm you have the right to submit the contribution under
the project's Apache-2.0 license.

## What belongs here

- `mcp/` — the MCP server, HTTP bridge and tests.
- `docs/` — public API/error/integration docs.
- `bench/` — the 6 public benchmark cases (self-built only).
- `examples/` — MCP transcripts and example agents.

**Never** submit: customer drawings or STEP files, `*.lic` / `*.pem` / `*.key`
files, revocation lists, signing tools, private keys, internal audit or
compliance documents. CI blocks these paths and scans for secret patterns.

## Before opening a pull request

1. Run the zero-dependency smoke test:
   ```bash
   node mcp/test/smoke.cjs
   ```
2. If you changed `bench/`, recompute with a licensed CLI:
   ```bash
   python bench/verify.py --cli /path/to/znk2_cli.exe --license /path/to/your.lic
   ```
   and regenerate `bench/MANIFEST.sha256` (sha256sum format).
3. If you changed the server, also run the full self-test when you have a kernel
   and license:
   ```bash
   node mcp/test/selftest.cjs   # 28 assertions
   ```
4. Keep `cannot_judge` three-valued. A change that silently maps it to `allow`,
   `reject`, or a pass rate will be rejected.
5. No new runtime dependencies without discussion; the server is intentionally
   zero-dependency (Node.js standard library only).
6. Update `NOTICE` if you add third-party code.

## Style

- Node.js: CommonJS, 2-space indent, `'use strict'`.
- Python: stdlib only, `ruff check` clean (CI runs it).
- Docs: English or Chinese are both fine; keep claims measurable and cite the
  version and command that produced a number.

## Review

The maintainers review for correctness, security and scope. Contributions that
require an internal kernel build cannot be verified by CI here; say so explicitly
in the PR instead of claiming a pass.
