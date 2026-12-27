# 默认语言与用户偏好

本地环境 `node e2e/locale.cjs`；已部署网站 `node e2e/locale.cjs --live`。

## 选择顺序

1. 已明确保存的 `sidecar_lang`（`"zh"` 或 `"en"`）始终优先。现有语言切换仍保存这里，并重载页面以重新计算所有模块级文案。
2. 没有有效手动选择时，网页读取 `navigator.languages` / `navigator.language`；Electron 读取只读的系统语言列表 IPC。Electron 的列表优先于网页回退。
3. 中文标签使用现有的中文（简体）文案，英文环境使用英文。若浏览器提供了偏好但不支持此语言，使用英文；完全不可检测时保持原来的中文默认值。

自动选择不会写回 `sidecar_lang`，所以不会把它伪装成用户手动确认过的偏好。浏览器或系统偏好变更在下次页面载入/手动重载时生效，不增加持续监视。

## 初始回答与语言

- `Auth` 把当前默认语言作为新用户首次建立设备/账号记录时的初始 `lang`，使新用户的初次回答也与当前语言一致。
- 已经存在的 `lang` 不因浏览器/系统变化而被覆盖。旧账号缺少该字段时才补充一次。
- 手动切换继续使用 `users.setLang`，语言选择始终属于用户，可随时改变；模型和语音选择沿用已有逻辑。

桌面仅暴露 `sidecar:system-languages` 的只读、有限长度语言列表，没有任意 Node API、系统设置修改或额外账号访问。解析过程在 UI 中完成。桌面接口失败或旧桥接不支持时，回退到浏览器的语言偏好。

相关代码：`src/lib/i18n.ts`、`electron/locale.cjs`、`electron/preload.cjs`、`electron/main.cjs`、`src/ui/Auth.tsx` 与 `convex/users.ts`。

## 验证边界

- `src/lib/i18n.test.ts` 覆盖地区语言标签、优先级、未知语言与手动覆盖。
- `src/lib/localeDesktop.test.ts` 隔离测试 Electron API 的首选列表、回退及不可用情况。
- `convex/sidecar.test.ts` 验证首次初始语言、重复登录不改偏好、WorkOS 和旧账号兼容。`scripts/live-checks/check-locale.cjs` 在独立临时设备账号上验证同样的线上契约。
- `e2e/locale.cjs` 用真实本地页面验证浏览器语言与手动偏好，并注入桌面桥验证优先级。测试在临时页面注入受控的浏览器 locale 与桌面桥，不修改用户的浏览器配置或系统语言，也不冒充真实桌面系统切换。

目前没有额外第三语言或自动机器翻译；缺少英文翻译的文案继续采用原有的中文回退。
