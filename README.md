# 薄膜剥离复核台

给材料实验室的本地试验工具。将校零、恒速剥离和松夹行程送入随附的良性测力样机，对照实际执行块和仪表示值，指出哪些位移有可靠读数，哪些位置需要另取试条。输入为合成台架数据，结论只适用于对应的实验计划，不能替代实物检测或认证。

## 运行

在 Linux x86-64 上使用 Node.js 22.23.4、npm 10.9.9、GCC 12.2.0、GNU ld 和 nm。需要支持 i386 静态裸机链接的 GCC，无需 32 位系统库。临时目录要允许执行，案卷所在本地文件系统须支持硬链接。依赖按 package-lock.json 用 npm ci --ignore-scripts 安装，已备好 node_modules 时直接运行。QEMU 11.0.2 由 qemu-portable-linux-x64-musl 0.2.1 提供，用 musl-sysroot-x86_64-linux-musl 0.1.2 的加载器和随包共享库独立运行，不修改系统库。无需外部服务、特权或硬件加速。

- `npm run build` 编译随附样机，显示 ELF 指纹和地址。执行物在临时目录中产生，用后清理。
- `npm test` 运行序列校验、仪表实跑、曲线与案卷用例。
- `npm run acceptance` 在临时案卷内完成失采、批准复测、比较、异位弱段、签发和重新实跑。
- `node cli.mjs pair steady gap` 实跑两条合成行程，查看路径、原始读出摘要与判读差异。另有 weak、burst、flat、slack、drift、limit、clip。
- `node cli.mjs help` 列出命令。所有输出为 JSON，失败在标准错误显示错误码并返回非零。

## 建立案卷

每个目录一个批次。执行写操作时将 JSON 文件交给 `node cli.mjs apply runs/film message.json`，也可把文件名改为短横线从标准输入读。操作回执带版本和前一记录摘要。下面的 JavaScript 可在项目根目录作为 ES 模块运行，也可直接使用 Desk 调用同样的功能。

```js
import { Desk } from './lab/desk.mjs'
import { standard } from './peel/method.mjs'
import { example } from './rig/strip.mjs'
const desk = new Desk('runs/film')
desk.open('init', standard('Film7', ['A', 'B']))
desk.measure('left', 1, example('steady', 'L', 'A'))
desk.measure('right', 2, example('weak', 'R', 'B'))
console.log(desk.sign('finish', 3, 'Lin'))
```

apply 的信封是 `{"op":"left","revision":1,"action":"measure","body":{"strip":...}}`，省略处分配完整试条对象。op 在本卷唯一，重交同一内容取回原回执，改内容要换号。revision 为读到的当前卷版本。并发时只有一个新版本能落地，冲突后先查 status。编号以字母开头，可有数字、下划线和短横线，最多 48 字符。

|action|body 与效力|
|---|---|
|open|采用 plan 命令输出的计划或同结构自定值，版本零。锁定 2 至 24 个不同位置及样机身份|
|measure|strip 为试条。复测时另带 replaces 指向获准替换的当前运行号，必须另取试条|
|request|run、reason、operator。仅 repeat 可申请，一次只能有一份有效申请|
|review|decision 为 release 或 reject，另填 reviewer、reason。仅所有位置合格但均值极差超限时可以会签|
|sign|operator 与会签人分开。复读全部原件，放行或拒收后封卷。署名为实验记录，不作密码学身份认证|

用 `node cli.mjs example steady` 取得试条模板。run 是运行号，piece 是物理试条号，slot 是取样位置，width 是宽度（微米）。rows 共 6 到 2048 点，tick 为严格递增毫秒数，x 为非递减微米数，adc 为 0 到 4095 的原始码。开头至少三个 zero 在零位校零，随后至少两个 pull 或 lost，末次 open 在最后位置松夹。lost 和 open 的 adc 填零。

## 读数和证据

样机只接受上述行程。实际输入为 PEL1、点数及逐点时间、行程、原码、模式，数值均为小端无符号 32 位。模式依次为 zero、pull、open、lost。样机把校零均值四舍五入后扣除，负读数归零，超过 3072 计为超量程，失采沿用前一示值。输出 PRG1 后逐点给序号、时间、位置和示值，尾部是点数和前文的 FNV-1a 校验。样机没有在端口输出路径标签。

用 QEMU 单线程 TCG 实际启动自带的 i386 ELF，采集样机代码区执行块与仪表端口，按本次构建入口和写出顺序核对。模拟器报告暂停且尚未执行的块不计入，比较只到完成测量的入口，不把主机地址当作试样差异。每次仍保留完整原件。校验失败不登记测量。程序不接受用户指定的执行物。

按计划 gain（每码微牛）和宽度换算 N/m。校零极差超过 zeroRange 时需复测。分析区间 start 到 end 以微米计。同一位置的首末点分别供进出段使用，静止不计功。相邻点任一失采或超量程、步长超过 maxJump、间隔超过 maxDelay，或速度不在 minSpeed 到 maxSpeed（微米/毫秒）内，整段不采信。只在原始支持范围内按直线截取边界，缺段不补零。有效长度须达到 minCoverage 千分比且最长连续空白不超过 maxBlind。

均值按有效行程加权，单位宽剥离功以 J/m 记。均值低于 minMean 或连续严格低于 weakBelow 的长度超过 maxWeakSpan 为不合格，缺证优先复测，保留已观察的问题。报告数值取六位小数后比较。各位置齐全后，有有效不合格即拒收，否则均值极差超过 maxSpread 交会签。有效失败不能靠重复送样改写。

## 复查

所有查卷命令紧接案卷目录，再带下列参数。

|命令|用途|
|---|---|
|status [版本]、trials 位置|查当时批次状态或指定位置的替代关系|
|read 运行号、at 运行号 微米|重算一条记录，或查看给定位移两侧的支持点和缺口|
|evidence 运行号 序号|查看以零起算的设备帧、端口十六进制和对应执行片段|
|compare 两个运行号|按序号对照两次示值、执行入口和所支持区段|
|changes 起始版本 结束版本|查看批准、替换、收敛或签发引起的批次变化|
|sheet [版本]、check 文件名|出具包含历史试条的清单，按相应版本复核清单内容及是否仍为现版|
|verify、rerun|分别按原件复算或再次运行样机，后者也核对旧试条的执行路径与读数|

journal 以不可覆盖的连续版本保存处置，records 按内容摘要压缩保存原始输入、样机身份、读出和轨迹。异常中止可能留下未引用的原件，verify 会列出，未登记的试验不参与签发。备份应同时复制两个目录，并在卷外留存最终回执供校对。摘要链用于发现不一致，无法单独证明整个目录从未被有意替换。
