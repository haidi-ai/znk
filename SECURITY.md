# Security policy

## Supported versions

| Version | Supported |
|---|---|
| `znk-mcp` 0.1.x (this repository) | ✅ |
| ZNKernel-II kernel binaries (separate product) | see your commercial agreement |

## Reporting a vulnerability

Email **huishanzhao@126.com** with a subject starting `[SECURITY]`. Please include
the version, platform, a minimal reproduction and the impact. Do **not** open a
public issue for an unfixed vulnerability.

We aim to acknowledge within 7 days and to agree a disclosure date with you.
Please give us a reasonable window before publishing.

## Scope

In scope for this repository:

- `mcp/server.cjs` — JSON-RPC surface, path allow-list, argument handling.
- `mcp/http-bridge/` — HTTP framing, session handling, CORS defaults.
- `bench/verify.py` — recompute script.

Out of scope here (report to your commercial support channel):

- The ZNKernel-II kernel, ZNGL licensing/activation/revocation.
- Customer license files and signing infrastructure.

## Rules for reports and pull requests

- **Never paste a `.lic` file, a private key, a revocation list or customer
  geometry** into an issue, PR, log or screenshot. Redact machine names and
  licence ids.
- The HTTP bridge binds `127.0.0.1` only and has no TLS/auth. Exposing it directly
  to a network is a misconfiguration, not a supported deployment.
- Demo mode is not a security boundary: it replays recorded samples and never
  reads a license file.

## Known limitations (by design)

- The MCP server has no authentication; it is a local stdio tool layer. Protect
  the process boundary instead.
- Path access is confined by `ZNK2_ALLOWED_ROOTS` (when set); the default is the
  process's own filesystem permissions.
- No audit log, quota or multi-tenancy. Put a hardened proxy in front of the
  HTTP bridge if you need those.
