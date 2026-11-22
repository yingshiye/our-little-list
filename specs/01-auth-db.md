# 01 数据库、权限、登录与个人资料

状态：草稿，等用户审阅。依据：REQUIREMENTS.md 第 3、4 节（登录、数据结构、照片）和第 6 节（视觉风格）。

## 目标
把地基打好：所有表和权限一次建好，两个人能登录、首次设置名字和小动物头像，看到一个手账风格的空壳首页。
本里程碑**不做**商品的增删改界面（那是里程碑 2）。

## 前置条件（用户完成，Codex 不做）
1. [x] 在 Supabase 新建项目。
2. [x] Authentication → Sign In / Providers → Email：保持开启，**关闭 "Allow new users to sign up"**。
3. [x] Authentication → Users → Add user：创建两个账号（邮箱 + 密码，勾选自动确认）。
4. [x] 把 Project URL 和 anon key 写进项目根目录 `.env.local`（变量名见 `.env.example`）。
5. [ ] 代码完成后：在 SQL Editor 里执行 `supabase/migrations/0001_init.sql`，再执行一条把两人加入 `members` 的语句（见下文）。

## 参考
- [cmintey/wishlist](https://github.com/cmintey/wishlist)（MIT）：「每人一个清单、对方能看」的模式和我们的 Mine / 对方页很像，界面和交互可以借鉴。
  Codex 的沙箱不能联网，这一条主要供 Claude 和用户审阅时参考；不要照搬它的代码或依赖。

## 要做

### A. 数据库迁移脚本 `supabase/migrations/0001_init.sql`
可以在一个全新的 Supabase 项目里一次执行成功；重复执行不要求支持。

表（字段名用 snake_case，所有表都有 `created_at timestamptz default now()`）：

| 表 | 关键字段 | 说明 |
|---|---|---|
| members | user_id (pk, → auth.users) | 白名单。只有在这里的账号能访问任何数据 |
| profiles | user_id (pk), display_name, animal, color | animal ∈ bunny/cat/dog/bear；color 为 `#RRGGBB` |
| lists | id, name, fx_cny_per_usd (>0), default_tax_rate (0–30，百分比), created_by | 活动 |
| budgets | (list_id, user_id) pk, amount_usd (≥0) | 每人每活动一份预算 |
| items | id, list_id, owner_id, name, priority, quantity (≥1, 默认 1), coupon_code, deadline (date), notes, status, chosen_option_id, actual_amount, actual_currency, main_photo_id, updated_at | priority ∈ must/want/if_deal（默认 want）；status ∈ want/ordered/arrived/cancelled/returned（默认 want） |
| options | id, item_id, variant, store, price (≥0), currency, url, channel, address, map_url, hours_note, tax_rate (可空=用活动默认), shipping_amount, shipping_currency, price_checked_at | currency ∈ USD/CNY；channel ∈ online/in_person |
| photos | id, item_id, option_id (可空), owner_id, path_full, path_thumb, width, height | 文件本身在 Storage |
| comments | id, item_id, author_id, body (1–500 字) | |
| reactions | (item_id, user_id, emoji) pk | emoji 限定为固定的几个 key（heart / love / meh / no），不是任意字符 |

外键：删除活动级联删除其商品；删除商品级联删除其选项、照片记录、留言、表情；`chosen_option_id`、`main_photo_id` 在对应行删除时置空。
`items.updated_at` 由触发器在更新时自动刷新。

### B. 权限（RLS）——本里程碑最重要的部分
所有表开启 RLS。定义一个函数 `is_member()`：当前登录用户是否在 `members` 里。

| 表 | 读 | 写 |
|---|---|---|
| members | 成员 | 不允许（只能在 SQL Editor 里由用户手动加） |
| profiles | 成员 | 只能新建/修改自己的 |
| lists | 成员 | 成员都能新建、修改；只有创建人能删除 |
| budgets | 成员 | 只能写自己的那一行 |
| items | 成员 | 新建时 owner_id 必须是自己；只有 owner 能改、删；owner_id 不可被改掉 |
| options / photos | 成员 | 只有所属商品的 owner 能增删改 |
| comments | 成员 | 作者必须是自己；只能改删自己的 |
| reactions | 成员 | 只能增删自己的 |

所有「成员」判断都必须用 `is_member()`，不能只判断「已登录」。

### C. 照片存储
- 在迁移脚本里创建私有 bucket `photos`。
- 路径约定：`{owner_id}/{item_id}/{随机id}-full.jpg` 和 `-thumb.jpg`。
- Storage 策略：成员可读；只能在以自己 user_id 开头的路径下上传、删除。
- 本里程碑只建 bucket 和策略，**不做**上传界面（里程碑 3）。

### D. 权限自测脚本 `supabase/tests/rls_check.sql`
用户可以在 SQL Editor 里直接运行。脚本在一个事务里模拟两个成员和一个非成员（通过设置 `role` 和 `request.jwt.claims`），最后 `rollback`，不留下任何数据。
至少检查下面每一条，每条输出一行 `PASS` 或 `FAIL: 原因`：
1. 非成员读不到任何 lists / items。
2. A 能新建自己的商品；A 不能以 B 的身份新建商品。
3. B 能读到 A 的商品，但改不了、删不了。
4. B 不能给 A 的商品加选项或照片记录。
5. B 能给 A 的商品留言、点表情；A 删不了 B 的留言。
6. A 不能改 B 的预算。
7. A 不能把自己商品的 owner_id 改成 B。
8. Storage：A 不能在 B 的路径下写文件（检查策略判断函数即可）。

### E. 前端
1. **删除里程碑 0 的共享口令门**和 `VITE_COUPLE_CODE`（代码、测试、`.env.example` 都清掉）。
2. **登录页**：邮箱 + 密码，登录失败显示明确的错误；没有注册入口。
3. **首次设置**：登录后若没有 profile，进入设置页：填名字、从 4 个动物（兔子、猫、狗、小熊）里选一个、选颜色（每个动物有默认色，提供 8 个预设色可选）。保存后进入首页。之后可从右上角头像进入同一页面修改。
4. **会话**：刷新页面保持登录；右上角头像菜单里有「Log out」。
5. **非成员**：账号登录成功但不在 members 里时，显示「This account isn't on the list」并提供退出按钮。
6. **首页空壳**：顶部 Tab：Mine / 对方名字 / Together，三个页面先只显示标题和一句占位文字。对方还没设置资料时，Tab 显示「Partner」。
7. **小动物头像组件** `Avatar`：用 SVG/CSS 画 4 种动物：兔子（长耳朵）、猫（尖耳朵）、狗（下垂的耳朵）、小熊（圆耳朵）。圆脸加各自的耳朵特征即可，简洁可爱，四种一眼能分清。参数为 animal、color、size。不用图片文件、不用 emoji。
8. **基础视觉**（之后所有页面沿用）：
   - CSS 变量定义：米白纸张底 + 淡点阵网格背景；深色模式为深色纸底（不是反色）
   - 字体：标题 Patrick Hand，正文和数字 Quicksand（Google Fonts，带系统字体回退）
   - 输入框字号 ≥ 16px（避免 iOS Safari 聚焦时放大）；适配 iPhone 安全区
   - 375px 宽无横向滚动
9. 数据访问集中在 `src/lib/` 下，页面组件不直接写 SQL 字符串或表名以外的查询细节。
10. 手写类型 `src/lib/types.ts`，与迁移脚本的表结构一致。

### F. 测试（vitest）
- Avatar：4 种动物都能渲染，不报错。
- 路由守卫：未登录 → 登录页；已登录无 profile → 设置页；已登录非成员 → 提示页；正常 → 首页。（Supabase 客户端用 mock，不连网）
- 设置页：名字为空不能保存。

## 验收标准
- [ ] `npm run build`、`npm test` 通过。
- [ ] `0001_init.sql` 在全新项目里一次执行成功。
- [ ] `rls_check.sql` 8 项全部 PASS。
- [ ] 浏览器里：错误密码有提示；两个账号都能登录；首次登录进入设置页，保存后进入首页；刷新保持登录；退出后回到登录页。
- [ ] 不在 members 里的账号看到提示页，读不到数据。
- [ ] iPhone 宽度（375px）下无横向滚动；点输入框页面不放大。
- [ ] 浅色、深色都正常显示。
- [ ] 代码和 `.env.example` 里不再有共享口令；仓库里没有任何真实密钥。
- [ ] 新增依赖为 0（Supabase 客户端已在里程碑 0 安装）。

## 不做
- 商品、选项、预算、活动的界面（里程碑 2）
- 照片上传（里程碑 3）
- 卡片墙/表格、排序筛选（里程碑 4）
- 留言表情界面（里程碑 5）
- 忘记密码、邮箱验证、注册

## 加入成员的语句（用户在执行迁移后运行）
```sql
insert into members (user_id)
select id from auth.users where email in ('第一个邮箱', '第二个邮箱');
```

---

## 审阅提示（给用户，不发给 Codex）
审这份任务书时，可以重点看：
1. **B 节权限表**：这是「对方只能看和留言」的真正保证。和你想的一致吗？例如：活动设置两人都能改、只有创建人能删，可以吗？
2. **表情只有 4 种固定 key**（heart / love / meh / no）：够用吗？想要哪几种？
3. **首页三个 Tab 在本里程碑只是空壳**：这是故意的，先把地基验收干净。
4. **验收标准要能被检验**：每一条都应该能明确回答「过了/没过」。你觉得哪条模糊，就改它。
5. **「不做」这一节**：防止 Codex 自作主张多做。你觉得有遗漏的可以加。
