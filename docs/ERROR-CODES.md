# 错误码手册（C ABI / CLI / 许可门）

> 适用：ZNKernel-II 2.36.0 对外接口。内核源码不包含在本仓库，本手册只写**对外契约**。
> 先读一句：**同一个数字在不同层含义不同**。集成商只需要盯自己调用那一层的表；把 ABI 的
> 2004 当成内部 Coincident、或把 CLI 的 2001 当成 ABI parse，都会误判。

## 1. 三层错误空间

| 层 | 谁看到 | 数字空间 | 入口 |
|---|---|---|---|
| A. C ABI | 直接调用 `znkernel2.dll` 的 C/C++ 程序 | 2001–2019、9002 | `zn_*` / `zn2_*` 返回值、`error.code` |
| B. CLI | 运行 `znk2_cli.exe` 的脚本/外壳 | 1001/1003/1004/2001/2010/4001/4003/4004/9999/9002 | `znk2-cli/1` JSON 的 `error.code` |
| C. 许可门 | CLI、插件、许可检查 | 1001/1002/1003/1004/2002/4001 | 许可校验状态 |

内核内部还有一套实现编号，但它在 ABI 边界被折叠，**不是**对外契约，因此不在本手册列出。

## 2. A 层：C ABI 错误码（对外契约）

成功统一为 `0`；失败为非 0，并返回 `{"ok":false,"error":{...}}`。字符串统一用
`zn_free()` / `zn2_free_string()` 释放。

| 码 | 宏 | 触发条件 | 处理建议 |
|---:|---|---|---|
| 0 | — | 成功 | 读 `result`；不要依赖 message 文本 |
| 2001 | `ZNK_ERR_PARSE` | 请求 JSON 语法错、字段类型错到无法解析 | 修 JSON；不要重试同一串 |
| 2002 | `ZNK_ERR_INVALID_ARGUMENT` | 缺必填字段、数值非法、空输入、参数越界 | 按 `error.message` 定位字段；补参数 |
| 2003 | `ZNK_ERR_UNKNOWN_PARAM` | 传了不认识的参数名 | 对照 API 参考的键表；未知键不应被静默忽略 |
| 2004 | `ZNK_ERR_UNSUPPORTED_OP` | 操作/构型超出当前解析能力（含 faceted fallback 超预算、DWG 导出只读） | 换 supported 构型；不要重复撞同一构型 |
| 2005 | `ZNK_ERR_CANNOT_JUDGE_INTERP` | 判定规则内插不可判 | 按“未判定”上报；补数据或改阈值后重跑 |
| 2006 | `ZNK_ERR_CANNOT_JUDGE_EXTRAP` | 判定规则外推不可判 | 同上 |
| 2007 | `ZNK_ERR_INTERNAL` | 内核捕获到异常/内部错误 | 记录输入与版本，反馈缺陷；不要在生产里无限重试 |
| 2008 | `ZNK_ERR_INVALID_HANDLE` | 句柄已销毁、伪造、或实体 ID 属于旧 revision | 重新导入/重建句柄；实体 ID 按 revision 失效是设计行为 |
| 2009 | `ZNK_ERR_CREATE_FAILED` | 创建实体失败（构造参数合法但内核拒绝） | 检查几何参数；查 `*_last_error` |
| 2010 | `ZNK_ERR_CANNOT_JUDGE_OPS` | 布尔构型可算但无解析构造（**未判定**） | 不得当 allow / reject；换构型或人工复核 |
| 2011 | `ZNK_ERR_AMBIGUOUS_GEOMETRY` | 几何歧义/退化/共面贴合 | 改构型：避免精确共面/相切退化 |
| 2018 | `ZNK_ERR_IMPORT_FAILED` | 文件导入失败（STEP/IGES/STL 等解析失败） | 检查文件与格式；开壳件仍可能导入成功但 `volume=null` |
| 2019 | `ZNK_ERR_WRITE_FAILED` | 导出写文件失败 | 检查路径/权限/扩展名与格式 |
| 9002 | `ZNK_ERR_NOT_IMPLEMENTED` | 未实现的能力（如非等比 `scale`、部分 feature、未知 transform 键） | 换路径；未知键会被显式拒绝而不是静默丢弃 |

实测对应关系（不要混淆）：

- 共面贴合 → ABI **2011**、CLI **2001**。
- 非等比 `scale` → **9002**，message 明确“不可表示”，不返回错误几何。
- faceted fallback 超 30,000 面 / 200 MiB → **2004**（CLI 1003），不产出半成品。

## 3. B 层：CLI 错误码（`znk2-cli/1`）

CLI 把 ABI 码反映射回 `zn2` 风格编号。外壳脚本通常看到的是这一层。

| CLI 码 | 由哪个 ABI 码映射 | 含义 | 处理建议 |
|---:|---:|---|---|
| 1001 | 2002 / 2003 / 2008 | 参数非法、未知参数、句柄无效（折叠） | 修参数或重建句柄 |
| 1002 | 许可过期（原样返回，不经映射） | 许可过期 | 续期 |
| 1003 | 2004 / 2005 / 2006 | 不支持 / 不可判（旧折叠） | 查能力矩阵；不可判按未判定 |
| 1004 | 许可门（原样返回） | 许可缺失 / 被吊销 / 吊销列表不可用 | 配 `ZNK2_LICENSE_FILE`、`ZNK2_REVOKE_LIST` |
| 2001 | 2011 | 几何退化/共面/奇异 | 改构型 |
| 2010 | 2010（默认分支） | 布尔构型不可判 | 未判定，不是通过 |
| 4001 | 2001 | JSON/许可文本解析失败 | 修文件格式；不要改签名 |
| 4003 | 2019 | 写文件失败 | 查路径/权限 |
| 4004 | 2018 | 导入版本/格式不匹配 | 换导出格式或修文件 |
| 9002 | 9002 | 未实现 | 换路径 |
| 9999 | 2007 | 内部错误 | 反馈缺陷 |

注意：`2010` 没有专门折叠分支，按默认值原样透出；如果你在外壳里只处理 1003/2004，会漏掉它。

## 4. C 层：许可错误码

许可校验状态到错误码的映射：

| 状态 | 码 | 含义 | 处理建议 |
|---|---|---|---:|
| `valid` | 0 | 许可有效 | 继续 |
| `missing` | 1004 | 文件不存在或为空 | 设 `ZNK2_LICENSE_FILE` |
| `malformed` | 4001 | 头/字段/日期非法 | 重新签发，不要手改 |
| `bad-signature` | 2002 | 载荷或签名被改 | 用原签发文件 |
| `expired` | 1002 | `expires < 今天（UTC）` | 续期 |
| `fingerprint-mismatch` | 1001 | 绑定了另一台机器 | 取新指纹后重新签发 |
| `feature-denied` | 1003 | 功能位未授权 | 扩功能位或换路径 |
| `revoked` | 1004 | `license_id`/`customer_id` 在吊销清单 | 联系供应方 |
| `revocation-unavailable` | 1004 | 吊销清单缺失/为空，按拒绝处理 | 补清单；不要绕过 |
| `revocation-malformed` | 4001 | 清单帧/字段/日期坏 | 换签名清单 |
| `revocation-bad-signature` | 2002 | 清单不是签发密钥签的 | 换签名清单 |
| `revocation-expired` | 1002 | 清单 `valid_until` 已过 | 换新清单 |

检查顺序固定为 **签名 → 吊销 → 过期 → 指纹 → 功能位**；任一环节缺失或坏都拒绝
（fail-closed）。

## 5. 错误信封与解析纪律

成功：`{"ok":true,"result":...}`。失败：

```json
{"ok":false,"error":{"code":2004,"category":"capability","recoverable":false,
 "hint":"...","feature_id":"...","parameter":"...","value":"...","message":"...",
 "entity_oid":"...","operation":"...","diagnostic_id":"..."}}
```

纪律：

1. **按 code 分支**，不要按 message 文本分支（文本会改，码是契约）。
2. `recoverable` 只是提示，不是重试许可；重试前先判断输入是否真的变了。
3. 句柄类错误（2008）不要复用旧句柄；实体 ID 跨 revision 后是 2008，需重新取。
4. `cannot_judge`（2010 / CLI 2010 / 判定结果里的 `cannot_judge`）一律保留原判，不能折算成
   allow，也不能折算成 reject。
5. 释放所有返回字符串；错误路径也要释放 `*out_json`（`zn2_adjudicate_run` 失败时同样分配）。

## 6. 常见触发例（2.36.0 实测）

| 现象 | 码 | 触发 |
|---|---|---|
| 圆柱端面与板面精确共面，subtract 失败 | CLI 2001 / ABI 2011 | 精确共面限制 |
| 两孔相交、盒上已有孔再加盲孔 | CLI 1003 | 多孔限制 |
| 正交等径 intersect（部分构型） | CLI 1001 / ABI 2011 | 退化/共面 |
| 球−柱盲孔从 +z 进入 | CLI 1003 | 方向性限制 |
| 非等比 scale | 9002 | 不可表示 |
| 未知 transform 键 | 9002 | 键表外 |
| faceted fallback 超 30k 面 / 200 MiB | ABI 2004 / CLI 1003 | 输出预算 |
| 开壳件 `--with-mass` | volume=null、`volume_source=open_shell`，不是错误码 | 开放壳 |
| 判定预算耗尽 | 结果码不是错误，`cannot_judge + reason=time_budget` | 预算 |

## 7. 未验证 / 边界

- 2016（容差超限）在 CLI 外壳的透传行为未单独实测。
- 本手册只覆盖 2.36.0；2.37 无产物，未验证。2.40.0 的公开判定期望见
  [`../bench/expected.json`](../bench/expected.json)。
