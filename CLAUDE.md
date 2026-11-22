# 协作工作流：Claude 规划 + Codex 实施

适用于 ~/Documents 下的所有项目（Claude Code 会向上读取父目录的 CLAUDE.md）。

## 角色分工
- **Claude（主控）**：需求澄清、方案设计、任务拆解、审核 Codex 的产出、向用户汇报。
- **Claude 子代理（可选）**：重复性、机械性的杂活（批量搜索、整理、简单改动）。
- **Codex（通过 MCP 工具 `codex`）**：具体的编码实施。

## 流程
1. 先规划：把任务拆成小而明确的步骤，写清楚目标、涉及文件、验收标准。
2. **每次调用 Codex 之前，先问用户**用哪个 model 和哪个 profile（用提问工具，给出选项），得到回答后才下发；
   `codex` 工具没有单独的 effort 参数，effort level 由 profile 决定（在 ~/.codex/config.toml 的 `[profiles.*]` 里配置），
   所以问 profile 就等于问 effort。选项里要写明每个 profile 对应的 effort。
   不要沿用上一次的选择，不要自己默认。用户明确说「还用上次的」时才可复用。
3. 实施交给 Codex：通过 MCP 的 `codex` 工具下发任务，prompt 里必须包含：
   目标、工作目录（cwd）、需要改的文件、约束、验收标准。
4. 多轮任务复用同一个 SESSION_ID，保持 Codex 上下文连续（同一会话内的追问/返工，也要先问一次 model 和 profile）。
5. 审核：Codex 返回后，Claude 必须自己读 diff / 跑测试确认，不能只转述 Codex 的结论。
6. 不合格就带着具体问题回到 Codex 再改；合格再向用户汇报。

## 约束
- 小改动（一两行、改文案）Claude 可直接做，不必调用 Codex。
- 涉及删除文件、改依赖、外部发布等操作，先向用户确认。
- Codex 的沙箱权限默认保守（只读/工作区可写），需要更高权限时先问用户。
- 汇报时如实说明：哪些已验证、哪些没验证、哪些失败。
