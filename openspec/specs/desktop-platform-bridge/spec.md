# desktop-platform-bridge Specification

## Purpose

定义桌面渲染进程与主进程之间的受限桥，以及 SQLite、文件系统、钥匙串、通知、字体、定位与媒体协议等桌面平台能力的可观察行为和安全边界。

## Requirements

### Requirement: 渲染进程无直接主机的 Node 与文件权限

桌面渲染进程 MUST 在启用 `contextIsolation`、关闭 `nodeIntegration` 与启用沙箱的配置下运行；页面只能通过 preload 暴露的白名单方法访问 SQLite、文件与其他原生能力。

#### Scenario: 页面尝试直接访问 Node
- **WHEN** 渲染页面读取 `window.require` 或尝试加载 `node:fs`
- **THEN** 这些能力不可用
- **AND** 页面仍可通过 `window.stillAliveDesktop` 调用桥方法

#### Scenario: IPC 来源校验
- **WHEN** 非应用页面或无效 sender 调用主进程桥
- **THEN** 主进程拒绝该调用

### Requirement: 桌面端 SQLite 复用移动端 schema 与迁移

系统 SHALL 在主进程中使用 SQLite 承载桌面数据，使用与移动端相同的表结构、schema 版本与迁移函数；渲染层 `expo-sqlite` 的 `SQLiteProvider` / `useSQLiteContext` 与 `runAsync`、`getFirstAsync`、`getAllAsync`、`execAsync`、`withTransactionAsync` 必须保持原有语义。

#### Scenario: 从旧版本数据库升级
- **WHEN** 桌面端打开一个由移动端旧 schema 版本产生的数据库
- **THEN** 迁移完成后 `user_version` 达到当前版本，已有记录保持可读

#### Scenario: 事务失败回滚
- **WHEN** `withTransactionAsync` 回调抛出错误
- **THEN** 该事务内的写入被回滚且错误继续向调用方传播

### Requirement: 文件服务限定在应用数据目录

文件桥 SHALL 只允许访问应用数据目录及其缓存目录，以及用户经系统文件对话框明确选择的文件；路径解析 MUST 拒绝目录穿越与越权访问。

#### Scenario: 路径穿越被拒绝
- **WHEN** 渲染层向文件桥传入 `../` 越出应用数据根目录的目标
- **THEN** 调用被拒绝并返回错误

#### Scenario: 用户选择外部文件导入
- **WHEN** 用户通过系统文件对话框选择文件
- **THEN** 该文件可被读取并复制到应用数据目录

### Requirement: 桌面端文件 API 与现有移动代码兼容

文件桥 SHALL 提供当前代码使用的 File、Directory、Paths、FileMode 与 legacy 文件系统 API 子集，保持同步/异步语义与 URI 形式一致，使现有的导入、相册、阅读与备份代码无需针对桌面重写业务逻辑。

#### Scenario: 现有媒体导入流程可用
- **WHEN** 桌面端调用 `persistPickedMedia` 的同一导入流程
- **THEN** 文件被复制到桌面数据目录并返回可由图片组件显示的 URI
- **AND** 元数据、校验和与大小与原流程一致

### Requirement: 本地媒体通过受控协议展示

渲染页面 SHALL 通过主进程注册的受控自定义协议显示应用数据目录中的图片、音频与 PDF/EPUB 资源，而不是直接加载不受控的 `file://` 路径。

#### Scenario: 展示应用内图片
- **WHEN** 页面渲染一个位于应用数据目录的媒体文件
- **THEN** 受控协议返回正确的 MIME 类型与内容

#### Scenario: 协议请求越权路径
- **WHEN** 页面请求应用数据目录之外的文件路径
- **THEN** 协议返回拒绝响应且不泄漏文件内容

### Requirement: 桌面端承接移动端敏感能力

桌面端 SHALL 使用系统钥匙串保存原来存于 `expo-secure-store` 与移动端 Keystore 的密钥，通知使用系统通知机制并在应用运行期间按生日与记忆提醒调度；字体、定位、剪贴板等能力 SHALL 在桌面有对应实现或明确的不可用状态，不得静默失败。

#### Scenario: 保存 AI 密钥
- **WHEN** 用户在桌面端保存 AI 提供商密钥
- **THEN** 密钥写入系统钥匙串而不是渲染层存储或日志

#### Scenario: 触发提醒
- **WHEN** 应用运行期间到达已启用的生日或记忆提醒时间
- **THEN** 系统发出通知，点击后打开对应记录或人物

### Requirement: 移动端专属能力在桌面端明确不可用

APK 安装、Play 应用内更新、Android 常驻通知与截屏保护 MUST 在桌面端不提供，也不得以崩溃或模糊提示阻塞其他功能；依赖这些能力的页面入口 SHALL 在桌面端隐藏或改为等价的桌面操作。

#### Scenario: 桌面查看更新设置
- **WHEN** 用户打开桌面端设置中的更新入口
- **THEN** 仅出现桌面更新能力，不出现 APK 安装或 Play 更新入口
