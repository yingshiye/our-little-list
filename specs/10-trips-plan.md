# 10 Trips 第一步：选择页、旅行、按天行程

状态：**审阅问题已全部确认，未下发。** 原型：design/trips-mockup.html（屏幕 1–4b）。

## 决策（用户原话，2026-11-30）
- 为什么做：「我们需要这个东西。」现在「一部分东西在聊天记录，一部分在备忘录，还有一部分在 Notion，我们真的根本不知道东西都在哪里」。
- 替代方案：聊天记录、备忘录、Notion，目前混着用，东西分散。
- 最可能怎么坏：「我们打不开，然后发现那个 link 真的不好用。」
- 同时编辑：只保存改过的字段。
- 离线：只能看不能改（第三步做）。

## 目标
登录后选 Shopping 或 Trips；两个人能一起建旅行、按天排行程，用 Apple Maps 导航。

适用于任何类型的旅行，不做滑雪、徒步等专用字段。

## 要做

### 1. 选择页和路由
- `/` 是选择页：Shopping、Trips 两个入口。
- 现有购物页面整体移到 `/shopping` 下（`/shopping`、`/shopping/partner`、`/shopping/together`、`/shopping/items/:id`、`/shopping/settings`、`/shopping/activities/new`）。行为不变。
- 旧地址（`/partner`、`/items/:id` 等）跳转到新地址。
- Trips 页面里能回到选择页。`/profile` 不变。

### 2. 数据库 `supabase/migrations/0003_trips.sql`
- `trips`：id、name（非空）、start_date、end_date（不早于 start_date，最长 60 天）、budget_usd（可空，≥0）、created_by、created_at。
- `trip_entries`：id、trip_id（删旅行时级联删除）、title（非空）、day_number（可空 = 还没定哪天，≥1）、time（可空）、address、notes、link、cost_usd（可空，≥0）、is_stay（默认否）、end_day_number（住宿退房是第几天，只有住宿可填，不小于 day_number）、created_by、created_at、updated_at。
- RLS：两个成员对两张表都能读、增、改、删；其他人什么都不能。
- 不改任何现有表和策略。迁移由用户在 Supabase 后台执行，附核对语句。

### 3. 旅行列表和新建
- 列表显示名字、日期、还有几天。
- 新建只填：Where、开始和结束日期、Budget（可空）。
- 能改旅行；删除要再确认一次，确认框写明会删掉多少条内容。

### 4. 行程页
- 按天分组（Day N · 日期），最后是 Not scheduled yet。
- 天内按时间排；没填时间的排在后面，按添加时间。
- 每条一行（时间 + 名字），点开看地址、notes、花费、link，以及 Directions、Edit、删除（两人都能删，要确认）。
- 折叠：放得下就全展开；放不下时按屏幕高度从第一天起整天展开，其余折成一行。第一天总是展开，不把一天切一半。旅行进行中从今天算起。用户手动展开/收起后不自动改回。
- 改旅行日期后条目按 Day N 跟着移动；天数缩短时超出的条目归到 Not scheduled yet，不删除。
- 打开页面和切回前台时重新读取。

### 4b. Stay 卡片
- 行程页顶部固定显示住处：名字、地址、入住和退房是第几天、notes（门锁密码等）、Directions。不用展开就能看到地址和 Directions。
- 一趟旅行可以有多个住处（公路旅行每晚换）。旅行中显示今晚住的那个，出发前显示第一个，其余可展开查看。
- 没有住处时只显示一个「+ Add stay」，不占地方（当天来回的旅行）。
- 添加住处：名字必填；地址、入住天、退房天、notes、花费、link 可选。住处不再重复出现在按天列表里。

### 5. 添加和编辑
- 只有名字必填；Address、Cost 可选；time、notes、link 收在 More 里。
- 选天：旅行 ≤7 天用按钮（4 个一行，含 Not sure），≥8 天用下拉。从某一天的「+ Add」进来时默认选中该天。
- 编辑时**只提交改过的字段**。对方已删掉该条时提示，不重新创建。
- 保存失败保留已填内容并可重试。

### 6. Apple Maps 链接
- 单条：`https://maps.apple.com/directions?destination=…&mode=driving`（不填 source）。
- 一天路线（Route）：**不填 source**（从当前位置出发）。按当天顺序取有地址的条目，最后一个作 destination，前面的依次作 `waypoint`。只有 1 个地址时同单条；没有地址不显示。住处不自动加进路线。
- Address 可以填文字地址或坐标（步道口、营地等没有门牌）。
- 所有参数做 URL 编码。Not scheduled yet 不进路线。
- link 字段只接受 http/https。

## 约束
- 不改依赖和 package.json。沿用现有 UI 风格、组件和动效变量；375px 优先，点击区域 ≥44px，支持深色。
- 不改购物清单的数据逻辑。现有测试只允许因路由变化改地址。

## 验收
- [ ] 现有测试全过，build 通过。
- [ ] 新测试覆盖：路线链接（0/1/多个地址、中文和特殊字符、坐标、备选不进路线、链接不含 source）；多个住处时显示哪一个；只提交改过的字段；天数缩短后条目不丢；7 天和 8 天的选天控件；`javascript:` 链接被拒；旧地址跳转。
- [ ] 两个账号都能改、删对方添加的内容；未登录读不到（直接调接口验证）。
- [ ] 375px 浅色和深色走查，无横向滚动。
- [ ] **用户在两部 iPhone 上点开单条导航和一条 4–5 个地点的路线**，地点认得对（要求 iOS 18.4+）。

## 不做（后续任务书）
- 第二步：To-do、Packing、预算条、Costs 清单、单独记一笔花费。
- 以后：从上一次旅行复制 To-do / Packing。
- 第三步：离线查看。**必须在 12 月中第一次旅行前完成**；这一步之前，没信号时打不开。
- 照片、留言、谁付的、多币种、app 内地图。

## 审阅结果
- 已确认（2026-11-30）：打开 App 先到 Shopping / Trips 选择页；花费两人共享，这一步能填能看即可，不分谁付、不做 AA；不要照片、多币种、app 内地图。
- 已确认：改旅行日期后，安排按「第几天」跟着走。
