# ZNKernel-II public benchmark v0 (6 cases)

Recomputable judgement benchmark: every case ships the **input geometry**, the
**expected verdict** measured with ZNKernel-II 2.40.0, the **recompute command**
and the input **SHA-256**. The point is not to trust a claim — it is to run the
same CLI and get the same rows.

## Version

- Kernel **ZNKernel-II 2.40.0**; CLI `znk2_cli.exe` SHA-256
  `5bc7a310f4aa7992549218d7028069140fdbbba75ead669532232cae3be9cce1`
  (a different CLI build can legitimately produce different rows).
- Running any case needs **your own** ZNKernel-II license, set through
  `ZNK2_LICENSE_FILE`. **No license file is included in this repository and none
  may be added to it.**

## Cases: 6 (all self-built, no customer data)

| id | part | rule | expected with 2.40.0 |
|---|---|---|---|
| NA01 | draft 0.5° | `manufacturing/draft_angle` | **reject** (minDraftDeg≈0.5 < 1.0) |
| NA02 | interference pair | `assembly/interference` | **reject** (interferenceVolume=1000 > 0) |
| NA03 | blind hole L/D 7.5 | `manufacturing/hole_depth_ratio` | **reject** (L/D=7.5 > 5.0) |
| NA04 | uneven wall | `manufacturing/wall_thickness_uniformity` | **reject** (variation=0.75 > 0.25) |
| NA05 | tiny opening | `quality/opening_radius` | **reject** (openingRadius=0.1 < 0.2) |
| C01 | flange | all 20 rules | allow 15 / reject 0 / cannot_judge 5 (all CJ not_applicable) |

`cannot_judge` is **undecided**, not a pass. A timeout or a non-zero exit is also
not a pass. Compare the rows, not a rolled-up "pass rate".

## Recompute

```powershell
$cli = 'C:\path\to\znk2_cli.exe'
$env:ZNK2_LICENSE_FILE = 'C:\path\to\your.lic'
cd bench
Get-Content requests/NA01.json -Raw | & $cli --json -    # one rule (stdin JSON)
& $cli adjudicate --file inputs/C01-flange.step           # all 20 rules
python verify.py --cli $cli                               # all 6: input SHA + verdict
```

`verify.py` exits 0 only when all six inputs match their SHA-256 and every verdict
matches `expected.json`.

## Directory

```text
bench/
  README.md          this file
  expected.json      6 public cases: input SHA-256 + expected verdict + recompute
  MANIFEST.sha256    per-file SHA-256 (sha256sum -c verifies)
  verify.py          recompute checker (SHA + verdict)
  inputs/            6 inputs (STEP + self-built recipe)
  requests/          CLI stdin JSON for NA01–NA05
  verdicts/          2.40.0 raw responses for the commands above
```

## Redactions (read this before diffing against your own run)

The recorded responses under `verdicts/` and the recipe under `inputs/` were
produced on an internal machine. Before publication, absolute machine paths were
rewritten to repository-relative paths and the `trace.licenseId` / `trace.runId`
values were replaced with `<redacted>`. Verdict rows, evidence values, rule ids,
thresholds and input hashes are untouched. An input whose SHA-256 no longer
matches `expected.json` is a broken baseline, not a passing one.

## Boundary

- This directory contains **self-built parts only**. Customer parts and customer
  names are never included; customer data may be used for internal validation
  under a separate written agreement, but it does not enter a public repository.
- The benchmark does not cover multi-body assemblies, general NURBS multi-loop
  booleans, or the full rule registry. It is a contract sample, not a conformance
  certificate.
