# 00 项目脚手架

## 目标
一个能在本地跑起来、手机宽度可用的空壳网站，后面每个里程碑只往里加页面和功能。

## 要做
1. 在项目根目录（/Users/yys/Documents/couple-lab）用 Vite + React + TypeScript 初始化。不要新建子文件夹；PLAN.md、specs/ 保持原样。
2. 路由（react-router）：`/budget`、`/blackfriday`、`/movies`、`/trips`，默认跳转到 `/blackfriday`。四个页面先只显示标题和一句「建设中」。
3. 顶部导航：四个链接，手机宽度下可横向滚动，当前页高亮。
4. 「我是谁」：导航右侧有 A / B 两个按钮，选择保存在 localStorage，全局可读（React context）。名字先写死为 "A" 和 "B"。
5. 共享口令门：先做成前端占位。访问任何页面前要求输入口令，口令与环境变量 `VITE_COUPLE_CODE` 比对，通过后记在 localStorage。口令不对显示明确错误。（真正的服务端校验放到接入数据库时再做，在代码注释里写明这一点。）
6. Supabase 连接：安装 `@supabase/supabase-js`，写 `src/lib/supabase.ts`，从 `VITE_SUPABASE_URL` 和 `VITE_SUPABASE_ANON_KEY` 读取。缺少环境变量时不要崩溃，而是在页面顶部显示一条提示「数据库未配置」。
7. 样式：纯 CSS（一个全局文件加变量），支持浅色和深色（prefers-color-scheme），375px 宽无横向滚动。不引入 UI 组件库、不引入 Tailwind。
8. 工程：`.gitignore` 包含 node_modules、dist、.env.local；提供 `.env.example`（只有变量名，值留空）；`git init` 并做第一次提交。
9. 测试：安装 vitest，写一个冒烟测试（App 能渲染且默认显示黑五页面标题）。

## 验收标准
- [ ] `npm install && npm run build` 无错误。
- [ ] `npm test` 通过。
- [ ] `npm run dev` 能启动；四个路由都能打开；根路径跳到 /blackfriday。
- [ ] 没设置口令环境变量或口令错误时不能进入页面。
- [ ] 点 A/B 切换后刷新，选择保持。
- [ ] 不设 Supabase 变量时页面能正常打开并显示提示，控制台无未捕获异常。
- [ ] `.env.local` 不在 git 跟踪里；`git log` 有一次提交。
- [ ] package.json 的依赖只有：react、react-dom、react-router-dom、@supabase/supabase-js 及 vite、typescript、vitest 和它们必需的类型/插件。

## 不做
- 不接数据库表，不写任何业务功能，不做图标和动画。
