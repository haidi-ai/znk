# ZNKernel-Ⅱ 模型卡 v0（V1.3）

> 日期 2026-11-29（2026-11-30 更新到 2.43.0）｜owner 执行组｜报告 1113｜model_card_version v0
> 模型标识：ZNKernel-Ⅱ **2.43.0 已发布产物**（2026-11-30；Windows x64 19 文件 / zip 5,399,199 B；Beta 部署 dist-2.43-linux）｜历史：**2.42.0 集成+gate 过、未部署**（1079）｜**2.41.0 已发版产物**（1055）｜规则包 20 条（rule_version 1.0/1.1/1.2/1.3；839/1095）｜契约 `znk2-cli/1`（ABI 83；2.43.0）

## 1 适用件型
- 解析族件：平面/柱/锥/球/环组合；机加工/钣金常见件（单实体、闭合、manifold）[1036][1095]。
- 排除：一般 NURBS 布尔、装配体多 body、torus 一般布尔；自由曲面只按 `approximated` 或 `cannot_judge`（KERNEL-AS-MODEL §6；1048:11）。

## 2 表示与前提
- B-rep 解析面（L0/L1）；输入须 closed/manifold；容差模型与阈值单位随规则给出 [1036][1095]。
- 自由曲面/开壳/多壳不得当解析族判；开壳默认 `cannot_judge`，`--repair` 只作显式修复（1036 §2/§7；1090 D-005）。
- Beta 口径：单实体、面数 ≤5,000、单文件 ≤20 MB（918；1078）；超出不判。

## 3 规则与阈值依据（20 条；1095）
| # | rule_id | 阈值 | KB | 工艺顾问 |
|---:|---|---|---|---|
| 1 | `manufacturing/min_wall_thickness` | 1.0 mm | 无 | 待工艺顾问 [1095] |
| 2 | `manufacturing/hole_penetration` | margin 0.5 mm | 无 | 待工艺顾问 [1095] |
| 3 | `manufacturing/draft_angle` | 1.0° | 有 KB-0006/0007 | 待工艺顾问 [1095/1107] |
| 4 | `manufacturing/sliver_face` | 0.02 | 无 | 待工艺顾问 [1095] |
| 5 | `quality/non_manifold` | 拓扑门 | 无 | 待工艺顾问 [1095] |
| 6 | `assembly/interference` | 0.0 mm³ | 有 KB-0004 | 待工艺顾问 [1095/1107] |
| 7 | `manufacturing/blade_thin_section` | 1.0 mm | 无 | 待工艺顾问 [1095] |
| 8 | `manufacturing/hole_depth_ratio` | 5.0 | 有 KB-0008 | 待工艺顾问 [1095] |
| 9 | `manufacturing/sharp_internal_corner` | 60° | 无 | 待工艺顾问 [1095] |
| 10 | `quality/small_feature` | 1.0 mm | 无 | 待工艺顾问 [1095] |
| 11 | `manufacturing/undercut` | 0.0 | 无 | 待工艺顾问 [1095] |
| 12 | `manufacturing/min_hole_diameter` | 1.0 mm | 无 | 待工艺顾问 [1095] |
| 13 | `manufacturing/wall_thickness_uniformity` | 0.25（maxWall 5.0 mm） | 无 | 待工艺顾问 [1095] |
| 14 | `quality/stress_concentration_corner` | 3.0（Kt） | 无 | 待工艺顾问 [1095] |
| 15 | `manufacturing/missing_fillet` | 45° | 有 KB-0002/0005 | 待工艺顾问 [1095] |
| 16 | `manufacturing/bridge_span` | 20.0 mm | 无 | 待工艺顾问 [1095] |
| 17 | `manufacturing/overhang_angle` | 45° | 无 | 待工艺顾问 [1095] |
| 18 | `manufacturing/step_height_ratio` | 2.5 | 无 | 待工艺顾问 [1095] |
| 19 | `manufacturing/residual_wall` | 1.0 mm | 无 | 待工艺顾问 [1095] |
| 20 | `quality/opening_radius` | 0.2 mm | 有 KB-0002/0005 | 待工艺顾问 [1095] |
- 7 个关键阈值：1.0°（#3）、0.0 mm³（#6）、45°（#15/#17）、5.0（#8）、0.25（#13）、0.2 mm（#20）、1.0 mm（#1/#7/#10/#12/#19）[1095]。
- KB 8 条全 `candidate`、`active=0`；team.yaml 无“工艺顾问”岗（1095 §1；1107 §结论）。

## 4 误差界
- 体积 rel error：16.STEP 二进制 STL `9.1753e-09`（1091）；C01 IGES `0.039%`（1079）；布尔 24 组合 `max rel=0`（1079）。
- `approximated`：B12/B21（1079）；自由曲面按 `approximated` 或 `cannot_judge`（KERNEL-AS-MODEL §6；1048:11）。
- 壁厚判定带 `cert±0.1 mm`（1036 §5）；每规则 `error_bound` 五键（819/1036）。未给数值界 = 未验证，不得当 0 误差。

## 5 保证
- `allow`/`reject` 必须有证书或可复算证据；`cannot_judge` 是无证书/未决，**不是通过、也不是不通过**（1090；1092）。
- 同输入同版本同判定：2.41→2.42 回归 `degradations 0 / waived 0 / semantic 0`、20 件 0 变化（1079）；契约 `DIFF 0`（1079）。
- 2.42→2.43 **不是零语义变更**：19 件/9 条规则命中 **48 项判定语义变更**，全部为 `reject → cannot_judge`（27 `threshold_unsourced` + 14 `value_floor_bound` + 7 `implicit_default`）；`reject→allow` 0、`allow→reject` 0。20 件汇总 allow 28 不变、reject 61→13、cannot_judge 311→359（2.43.0 发布说明；T-1262）。
- false-allow 目标 0（1079）；本卡只保证适用域内，域外 fail-closed。

## 6 已知失效
- 2.43.0 修复：L34 网格下限副作用（hexapod 294,172 → 30,300 → 恢复 294,172；T-1262）；15.STEP 导出恢复 `ok=true`：1,808,678 三角 / rel_err 1.99e-07 / truncated=3（#566/#567/#568 三面仍截断，但由静默改为可见）/ 2,416 s（T-1262）。
- 口径注记：D-002 的 **904,986 三角**为 **2.42 历史例**（2.42 独立解析器回归例），与上条 1,808,678 三角运行/参数不同，**不可横比**（2.43.0 发布说明；DEFECT-REGISTER:12）。
- 16.STEP 二进制 STL：已修（1091）：21,158,734 B / 423,173 三角 / rel `9.1753e-09` / `round_trip true`；修前 1,618/423,173 法向翻转（2.42 历史）。
- 15.STEP（2.42 历史）：455.78 s（1057）→633.6 s（1091）三角预算失败，code 1001，未落盘；2.43.0 已恢复导出（见首条）。
- 1.STEP：269.36 s（1057）→360.7 s（1091）退化三角失败，code 2001，未落盘；2.42 历史例因 120 s 墙钟预算在 123.43 s 触发（1079）。
- 7.STEP：水密 600 s 硬超时不可测，G2 分母 19（1036 §2/§7；1090 D-004）；开壳 48 solids/61 shells（1090 D-005）。
- NURBS 布尔：一般 NURBS 布尔缺（1048:11；FREEFORM-BOOLEAN-ALGO §1）；2.42 历史例布尔 24/24 中 B12/B21 为 `approximated`（1079）。

## 7 评测集
- bench-v0 26 = 6 公开 + 20 内部（1051；bench README）；公开 `verify.py` 6/6（KERNEL-AS-MODEL §6）。
- C01：15 allow / 0 reject / 5 cannot_judge（20 分母；applicable 15/15=100%）（1036；1079/1089）。
- fail-library 19 条（1051）；20 件客户件 300 规则格 A28/R61/C311（1079 §0）。

## 8 复算命令
```powershell
$env:ZNK2_LICENSE_FILE='E:\ai-crew-assets\ZNKernel-II\licenses\internal\znk2-internal.lic'
python E:\ai-crew-assets\cases\bench-v0\verify.py --cli E:\ai-crew-assets\ZNKernel-II\dist-2.43\znk2_cli.exe
E:\ai-crew-assets\ZNKernel-II\dist-2.43\znk2_cli.exe adjudicate --file E:\ai-crew-assets\cases\bench-v0\inputs\C01-flange.step --json --no-cache
```

## 9 版本与变更
- 2.43.0（2026-11-30）：**已发布**（GitHub Release v2.43.0，draft=false）；Windows x64 19 文件 / zip 5,399,199 B / SHA256 `238107e3474cc890c738e34a4f4521fbac685853b7c1eddda31a680d3076062e`；Beta 部署 dist-2.43-linux。关键差异：T-1262 网格修复（L34 下限副作用；15.STEP 导出恢复）；**48 项判定语义变更**（全部 `reject → cannot_judge`；`reject→allow` 0、`allow→reject` 0）。
- 2.42.0（历史）：集成完成（dist-2.42 19 文件 / 15,196,350 B；1079）；gate 25/25、5,239.9 s（1079）；变更 = 新增 IGES 5.3 导出（1079）。
- 2.41.0（历史）：已发版产物（dist-2.41 19 文件 / 15,188,670 B；1055）；Beta 实测仍 2.40.0（1084）。
- 2.41 → 2.42（历史）：待定（未发布/未部署；回滚点 dist-2.41；1079）。
- 2.42 → 2.43：已发布（见上）；旧包 dist-2.42 留作历史回滚点。

## 10 依据
- A：本件；`E:\ai-crew-assets\docs\KERNEL-AS-MODEL.md` §6；`E:\ai-crew-assets\docs\KB-PROCESS-v0.md`；`E:\ai-crew-assets\docs\DEFECT-REGISTER.md`；`docs/releases/2.43.0.md`（T-1262 网格修复 / 48 项语义变更 / 904,986 = 2.42 历史例）。
- B：1079/1091/1092/1036/1035/1057/1090/1095/1107 报告原文；T-1262 账本 note（2026-11-30 16:41）；2.43.0 发布物 19 文件 / zip 5,399,199 B。
- C：15+0+5=20、1,618/423,173、24/24、26=6+20；2.43 二十件 28/13/359 与 61−13 = 359−311 = 48。
