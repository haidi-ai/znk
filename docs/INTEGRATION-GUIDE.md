# C ABI 集成指南（Windows x64，MinGW 已验证 / MSVC 未验证）

> 适用：ZNKernel-II 2.36.0 发行件。内核二进制与头文件**不包含在本仓库**；本文描述随
> 商业发行件提供的 C ABI。数字标注版本，未验证的路线会直接写明。
> 一句话：**MinGW/GCC 是随包验证过的路线；MSVC 本版不附带 `.lib`，属未验证路线**。

## 1. 发行件里有什么

```text
znk/
├─ znkernel2.dll           C ABI 内核（stripped；83 个 zn_*/zn2_* 导出）
├─ libznkernel2.dll.a      MinGW/GCC 导入库
├─ znk2_cli.exe            JSON in/out CLI（可先用来验证许可与环境）
├─ include/znk.h           需要包含的头文件（公开 ABI 面）
├─ MANIFEST.sha256 / SIGNATURE.txt / PUBLIC-KEY.txt   发行签名清单
├─ BUILD-INFO.txt          构建记录
└─ samples/                加密数据样例
```

没有 `znkernel2.lib`（MSVC 导入库）。这是发行件的事实，不是安装遗漏。

## 2. 调用约定与内存规则

- 导出为 `extern "C"`，句柄是 `unsigned long long`（`zn_handle`），`0` 为无效。
- 字符串返回值由库分配，调用方用 `zn_free()`（或 `zn2_free_string()`）释放；**不要** `free()`。
- 结果式入口（`zn2_*`）返回 `int`：`0` 成功，非 0 为 ABI 错误码，并同时给 `char** out_json`。
- 失败时 `*out_json` 仍可能被分配，错误路径也要释放。
- 头文件用 `ZNK_API` 宏处理 `dllexport/dllimport`；C 与 C++ 都可包含。

## 3. 最小可运行示例（导入 → 判定 → 导出）

```c
/* example.c — MinGW: gcc -std=c11 example.c -I znk/include -L znk -lznkernel2 -o example.exe */
#include <stdio.h>
#include <string.h>
#include "znk.h"

static int fail(const char* what, int rc, char* js) {
    fprintf(stderr, "%s failed rc=%d json=%s\n", what, rc, js ? js : "(null)");
    if (js) zn2_free_string(js);
    return 1;
}

int main(void) {
    unsigned long long body = 0;
    char* out = NULL;
    int rc;

    /* 1) 导入：内容探测，不依赖扩展名 */
    rc = zn2_io_import_file("bench/inputs/C01-flange.step", NULL, &body, &out);
    if (rc != 0 || body == 0) return fail("import", rc, out);
    printf("import: %s\n", out);
    zn2_free_string(out); out = NULL;

    /* 2) 判定：body 传句柄；params 省略即用默认 */
    char req[256];
    snprintf(req, sizeof req, "{\"body\":%llu,\"params\":{}}", body);
    rc = zn2_adjudicate_run(req, &out);
    if (rc != 0) return fail("adjudicate", rc, out);
    printf("adjudicate: %s\n", out);   /* result.results[].verdict ∈ allow|reject|cannot_judge */
    zn2_free_string(out); out = NULL;

    /* 3) 导出：扩展名 + fmt 路由，写出后自读回校验 */
    rc = zn2_io_export_file(body, "out.stl", "stl", NULL, &out);
    if (rc != 0) return fail("export", rc, out);
    printf("export: %s\n", out);
    zn2_free_string(out); out = NULL;

    zn_solid_destroy(body);            /* 释放句柄 */
    return 0;
}
```

构建与运行（MinGW）：

```bat
set ZNK2_LICENSE_FILE=C:\path\to\customer.lic
gcc -std=c11 example.c -I znk\include -L znk -lznkernel2 -o example.exe
copy znk\znkernel2.dll .
example.exe
```

期望（C01，2.36.0 实测）：导入 `volume=133789.8239592766`、`volume_source=analytic`、
`closed=true`；判定 20 条 `10/0/10`；STL 672 三角 / 33,684 B。

注意：`zn2_io_import_file` 得到的 body 句柄可直接交给 `zn2_adjudicate_run` 的 `body`
字段（ABI 契约：`body/otherBodies` 为句柄，无效句柄返回 2008）。

## 4. MinGW（已验证路线）

- 工具链：随包构建记录为 `g++ (GCC) 16.2.0`、`-std=c++20 -O3 -DNDEBUG`、
  `-static-libgcc -static-libstdc++`、`strip --strip-all`。
- 导入库：`libznkernel2.dll.a`。
- 命令：`gcc ... -I znk/include -L znk -lznkernel2`。
- 运行：`znkernel2.dll` 与可执行文件同目录，或在 `PATH` 中。
- 已验证范围：2.36 发行件在 Windows x64 上通过随包 gate 与签名清单校验；**未做**
  任意宿主工程的链接矩阵。

## 5. MSVC（本版未验证，按以下任一方式自建）

本版不附带 MSVC `.lib`。可选：

**A. 生成导入库（需本机有 VS 工具链，未在本版验证）**

```bat
dumpbin /exports znkernel2.dll > exports.txt
:: 依据导出表写 znkernel2.def（LIBRARY znkernel2 / EXPORTS ...）
lib /def:znkernel2.def /machine:x64 /out:znkernel2.lib
cl example.c /I znk\include znkernel2.lib
```

**B. 运行时绑定（`LoadLibrary` + `GetProcAddress`，未在本版验证）**

适合不想生成 `.lib` 的宿主；按 `znk.h` 的签名定义函数指针。注意：这条路线绕过头文件的
静态类型检查，函数名/签名必须逐字对齐。

两条 MSVC 路线都**没有**本版实测证据；交付前请在你的目标编译器上自行编译并跑通第 7 节
验收清单。

## 6. 许可、线程与预算

### 6.1 许可

- 环境变量：`ZNK2_LICENSE_FILE`（许可文件）、`ZNK2_REVOKE_LIST`（吊销清单；也可放在许可
  同目录的 `REVOKE-1.txt`）。
- 失败码：1004 缺失/吊销、1001 指纹不符、1002 过期、4001 格式坏、2002 签名坏。
- **边界（重要）**：CLI 与插件会做许可门；**直接调用 DLL 的 C ABI 不受这道门约束**。
  嵌入 DLL 的产品必须自行设计鉴权/授权，或在服务层统一用 CLI/插件。
- `max_concurrent` 只在插件进程内计数；**跨进程不强制**，多租户要自己在服务层限流。

### 6.2 线程

- 句柄表有互斥保护，可多线程调用；**同一个 body 句柄不要跨线程并发修改**。
- `zn2_session_create/destroy` 提供线程级会话作用域；独立会话可并行跑布尔/只读查询。
- 属性上限：每实体 64 个；`entity_id=0` 表示整个 body。

### 6.3 超时与预算

- `adjudicate` 只有一个总预算轴，覆盖 STEP 导入 + 全部规则 + 三角化；默认 **120 s**。
- 优先级：显式参数 > 环境 `ZNK_ADJ_WALL_BUDGET` > 默认。
- 显式参数：请求 JSON 的 `wall_budget_sec` 或 `budget_ms`；两者同时给取较小者。
- 预算内判不了 → `cannot_judge + reason=time_budget`（`budget_ms` 更早到点为
  `budget_exhausted`）。**都是未判定，不是 allow，也不是错误码。**
- 其他操作没有统一墙钟；长任务建议在宿主进程加看门狗或进程隔离，不要依赖内核内部超时。

## 7. 集成验收清单

- [ ] `znk.h` 在你的 C/C++ 工程编译通过（C11 / C++20 均试）
- [ ] `--version` 得到 `2.36.0`；发行包签名清单校验通过（若发行包带签名）
- [ ] 无许可时 import 返回 `1004`；有许可时 C01 导入 `volume=133789.8239592766`、
      `volume_source=analytic`
- [ ] 判定返回 20 条；`cannot_judge` 在业务层保持“未判定”
- [ ] STL 导出 672 三角 / 33,684 B；`round_trip_verified=true`
- [ ] 错误路径：无效句柄 → `2008`；未知参数 → `2003`；非等比 scale → `9002`
- [ ] 所有返回字符串都被释放（含错误路径）

## 8. 未验证 / 不承诺

- MSVC（cl/clang-cl）编译、MSVC `.lib`、ARM64、macOS、Linux 二进制：**未验证**（本版发货
  只 Windows x64）。
- 任意宿主工程/任意编译选项的链接矩阵：未验证。
- 跨进程并发配额、服务层鉴权：内核不提供，需自建。
- 直接 DLL 调用不触发许可门；不要把它当成授权系统。
- 2.37 无产物，未验证。

## 9. 相关材料

- 公开基准与复算命令：[`../bench/README.md`](../bench/README.md)。
- 错误码分层：[`ERROR-CODES.md`](ERROR-CODES.md)。
- 快速上手：[`API-QUICKSTART.md`](API-QUICKSTART.md)。
