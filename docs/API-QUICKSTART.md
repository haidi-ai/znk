# API 快速上手：导入 → 判定 → 导出

> 适用：Windows x64；ZNKernel-II 2.36.0 发行件。文中的 C01 数字均来自 2.36.0
> 出货件实测；2.40.0 的公开基准期望见 [`../bench/expected.json`](../bench/expected.json)
>（同一输入、规则版本不同，数字会变）。未验证的事项会直接标注。
> 内核二进制不在本仓库；使用几何工具需要单独取得许可，本文不含任何许可文件。

## 0. 你会得到什么

一条可复算的链路：**STEP 导入 → 20 条规则三态判定 → STL/STEP 导出**。判定结论只有三种：
`allow`、`reject`、`cannot_judge`。`cannot_judge` 表示证据不足，**不是通过**，不得当成
`allow` 使用。

## 1. 解压与校验

```powershell
# 以你的发行包为准：逐文件 SHA256 + 字节校验
$bad=0; $n=0
Get-Content .\MANIFEST.sha256 | ForEach-Object {
  if ($_ -match '^([0-9A-Fa-f]{64})\s+(\d+)\s+(.+)$') {
    $n++; $want=$matches[1].ToUpper(); $bytes=[int64]$matches[2]; $rel=$matches[3]
    $f=Get-Item -LiteralPath $rel
    $got=(Get-FileHash -LiteralPath $rel -Algorithm SHA256).Hash
    if ($got -ne $want -or $f.Length -ne $bytes) { $bad++; Write-Host "FAIL $rel" }
  }
}
Write-Host "checked=$n bad=$bad"    # 期望 bad=0
```

数字不对先停，不要拿半包排查。

## 2. 许可门

ZNK 是采购项。许可文件由供应方按机器指纹签发；没有许可时几何操作会被拒绝，这是
**许可门生效，不是故障**。

```powershell
$env:ZNK2_LICENSE_FILE = 'C:\path\to\customer.lic'
$env:ZNK2_REVOKE_LIST  = 'C:\path\to\revoke.txt'

znk2_cli.exe --version
# 期望 kernel_version 2.36.0

znk2_cli.exe --json '{"op":"fingerprint"}'
# 把 result.fingerprint 交给供应方签发许可

znk2_cli.exe --json '{"op":"license-check-file","path":"C:\\path\\to\\customer.lic"}'
# 期望 status=valid、code=0
```

无许可时的预期：

```bat
znk2_cli.exe import --file bench\inputs\C01-flange.step
:: {"ok":false,"error":{"code":1004,"message":"license required (status=missing)..."}}
```

许可失败码：1004 缺失/吊销、1001 机器不匹配、1002 过期、4001 格式坏、2002 签名坏。
许可检查顺序为 **签名 → 吊销 → 过期 → 指纹 → 功能位**，吊销列表缺失也按拒绝处理
（fail-closed）。

> 边界：许可门在 **CLI 与插件层**执行；直接调用 `znkernel2.dll` 的 C ABI 不受这道门约束。
> 做多租户服务时，必须在服务层补鉴权与配额。

## 3. 导入

```bat
znk2_cli.exe import --file bench\inputs\C01-flange.step --with-mass
```

C01 实测（2.36.0）：

- `solids=1`；`v=28 / e=47 / f=11 / s=1`
- `volume = 133,789.8239592766 mm³`
- `volume_source = analytic`、`closed = true`
- `area = 33,757.07968274429`

两种导入路径要分清：

- `import --file X`：快路径，只做解析 + 拓扑 + 包围盒；`volume/area/centroid` 字段存在但为
  `null`（**未测量**）。
- `import --file X --with-mass`：历史测量路径，逐字段实测；100 MB 级件可能是分钟级。

`--repair` 与 `--watertight-repair` **不会自动执行**，必须显式开启。

## 4. 判定

```bat
znk2_cli.exe adjudicate --file bench\inputs\C01-flange.step
```

C01 在 2.36.0 上实测：20 条规则 → `allow 10 / reject 0 / cannot_judge 10`。
2.40.0 的公开基准是 `allow 15 / reject 0 / cannot_judge 5`（见 `bench/expected.json`）。
读结果时只看三处：

1. 每条 `verdict`：`allow` / `reject` / `cannot_judge`；
2. `reason`：为什么不可判，例如 `time_budget`、`coverage_incomplete`、`open_shell`；
3. `evidence`：规则实际量到的值、阈值、单位与 `rule_version`。

验收口径：

- `cannot_judge` **不是** allow，也不等于 reject；
- 不给“总通过率”这类合并指标；按规则逐条读；
- 同一输入同参数重复跑，结果应逐字段一致。

## 5. 导出

```bat
:: STL
znk2_cli.exe export --file bench\inputs\C01-flange.step --format stl --out out.stl

:: STEP（回读校验）
znk2_cli.exe export --file bench\inputs\C01-flange.step --format step --out out.step --schema AP242 --length_unit mm
```

C01 STL 实测（2.36.0）：672 三角 / 33,684 B / `watertight=true` /
`round_trip_verified=true` / `volume_rel_error=7.99e-10`。STEP 支持 AP203 / AP214 / AP242；
AP242 是几何子集，**不含 PMI/装配语义**。

## 6. 错误码速查

| 你看到的 | 含义 | 先做什么 |
|---|---|---|
| CLI `1004` | 许可缺失/被吊销/吊销列表不可用 | 设 `ZNK2_LICENSE_FILE`；核对 `--version` 与许可机器指纹 |
| CLI `1001` | 机器指纹不匹配 / 参数非法 | 重新取指纹、重新签发；检查参数 |
| CLI `1002` | 许可过期 | 续期 |
| CLI `4001` | 许可或输入 JSON 解析失败 | 检查文件编码/格式；不要手工改签名 |
| CLI `1003` | 不支持的操作/能力 | 查能力矩阵；不要重试同一构型 |
| CLI `2001` | 几何退化/共面/奇异 | 改构型：让切刀不精确共面 |
| CLI `2010` | 布尔构型“不可判” | 按未判定处理；不要当 allow |
| ABI `2010` | 同上（C ABI 专用码） | 同上 |
| ABI `2011` | 几何歧义/退化 | 检查输入几何与容差 |
| ABI `9002` | 未实现的能力（如非等比 scale） | 换 supported 路径；不要静默降级 |
| 判定 `reason=time_budget` | 预算内没算完 | 加 `--budget` 或 `ZNK_ADJ_WALL_BUDGET`；不能当通过 |

完整分层错误码见 [ERROR-CODES.md](ERROR-CODES.md)。

## 7. 超时与预算

`adjudicate` 的默认墙钟是 **120 s**，覆盖整个调用（STEP 导入 + 全部规则 + 三角化）。
优先级：显式参数 > 环境变量 > 默认值。

```bat
znk2_cli.exe adjudicate --file big.step --budget 300
:: 或 --budget-sec 300 / --budget-ms 300000；同时给两个显式值时取较小者
set ZNK_ADJ_WALL_BUDGET=300
```

预算内判不了的规则一律返回 `cannot_judge + reason=time_budget`（`budget_ms` 早到点时为
`budget_exhausted`），都不是 allow。

## 8. 10 分钟验收清单

- [ ] 发行包 MANIFEST 校验 `bad=0`
- [ ] `--version` 输出 `2.36.0`
- [ ] 无许可 import 返回 `1004`；有许可 import 成功
- [ ] C01 导入 `volume=133,789.8239592766`、`volume_source=analytic`、`closed=true`
- [ ] C01 判定 20 条；`cannot_judge` 没有被写成 allow
- [ ] C01 导出 STL 672 三角 / 33,684 B / `watertight=true`

## 9. 下一步

- 复算公开基准：[`../bench/README.md`](../bench/README.md)。
- 写代码集成：[INTEGRATION-GUIDE.md](INTEGRATION-GUIDE.md)。
- 确认能力边界：[`../README.md`](../README.md) 的 “Boundaries”。
- 未验证：本机只覆盖 Windows x64 + MinGW；Linux/macOS/ARM/MSVC、Safari/iOS/Android/
  国产浏览器均未验证。
