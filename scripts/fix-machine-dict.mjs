/**
 * Post-process machine-translated entries so terminology matches the manually
 * curated dictionary (agent=智能体, issue=任务, routine=例行任务, ...).
 *
 * Reads dictionary/batch-machine.json, normalizes wording, drops junk entries
 * and rewrites the file in place.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const inputArg = process.argv[2] ?? "dictionary/batch-9.json";
const outputArg = process.argv[3] ?? inputArg;
const INPUT = resolve(ROOT, inputArg);
const OUTPUT = resolve(ROOT, outputArg);

const raw = JSON.parse(readFileSync(INPUT, "utf8"));

// Exact overrides for high-visibility strings where MT is misleading.
const OVERRIDES = {
  "New issue": "新任务",
  "New issues": "新任务",
  "Issue comment": "任务评论",
  "Issue chat review surface": "任务聊天审核界面",
  "Validation issue": "验证问题",
  "Issue a token": "签发令牌",
  "Issue a reusable token for an external client. Its name is also used as the client label.":
    "为外部客户端签发可重复使用的令牌。其名称也用作客户端标签。",
  "Thread": "线程",
  "Saved thread": "已保存的线程",
  "Checks": "检查",
  "Check": "检查",
  "Board": "看板",
  "Board (human)": "看板（人类）",
  "Run a routine now": "立即运行例行任务",
  "Heartbeat run #": "心跳运行 #",
  "When to run": "何时运行",
  "Recent runs": "最近运行",
  "No routines": "暂无例行任务",
  "Has routines": "有例行任务",
  "Routine runs": "例行任务运行",
  "Routine tasks": "例行任务",
  "Sort routines": "排序例行任务",
  "Add a routine": "添加例行任务",
  "Group routines": "分组例行任务",
  "Search routines": "搜索例行任务",
  "Routine columns": "例行任务栏",
  "Restore routine": "恢复例行任务",
  "Archive routine": "归档例行任务",
  "View routines →": "查看例行任务 →",
  "Search routines…": "搜索例行任务…",
  "Routine activity": "例行任务动态",
  "Make it a routine": "设为例行任务",
  "Routines controls": "例行任务控制",
  "Routine set up:": "例行任务设置：",
  "Save routine": "保存例行任务",
  "Edit routine": "编辑例行任务",
  "Agent": "智能体",
  "Agents": "智能体",
  "agent": "智能体",
  "agents": "智能体",
  "New agent": "新智能体",
  "New agents": "新智能体",
  "Add agent": "添加智能体",
  "Add an agent": "添加智能体",
  "No agents yet": "暂无智能体",
  "No agents yet.": "暂无智能体。",
  "Default agent": "默认智能体",
  "Choose an agent": "选择智能体",
  "Pause agent": "暂停智能体",
  "Terminate agent": "终止智能体",
  "Duplicate agent": "复制智能体",
  "Agent view": "智能体视图",
  "Agent run": "智能体运行",
  "Agent plan": "智能体计划",
  "Agent tasks": "智能体任务",
  "Agent history": "智能体历史",
  "Agent roster": "智能体名册",
  "Agent filters": "智能体筛选",
  "Agent artifacts": "智能体产物",
  "Agent avatar": "智能体头像",
  "Agent Actions": "智能体操作",
  "Copy agent ID": "复制智能体 ID",
  "Shared agent.": "共享智能体。",
  "Assigned agent": "分配的智能体",
  "Filter by agent": "按智能体筛选",
  "Any agent": "任意智能体",
  "Switch agent": "切换智能体",
  "ACP agent": "ACP 智能体",
  "Agents using": "使用中的智能体",
  "Agents controls": "智能体控制",
  "Duplicate Agent": "复制智能体",
  "Agent ID": "智能体 ID",
  "Me": "我",
  "Ask": "询问",
  "Max": "最大",
  "Kit": "套件",
  "Row": "行",
  "Rows": "行",
  "Raw": "原始",
  "Bot": "机器人",
  "For": "用于",
  "The": "",
  "Idle": "空闲",
  "Drop": "丢弃",
  "Views": "视图",
  "Review": "审核",
  "Reviews": "审核",
  "Policy": "策略",
  "Progress": "进度",
  "Complete": "完成",
  "complete": "完成",
  "Arguments": "参数",
  "Commit": "提交",
  "Branch": "分支",
  "Branches": "分支",
  "Vault": "保险库",
  "Vaults": "保险库",
  "Legacy": "遗留",
  "Surface": "界面",
  "Unhealthy": "异常",
  "Private": "私有",
  "Model": "模型",
  "Models": "模型",
  "Reported": "已报告",
  "Withdraw": "撤回",
  "Receipts": "回执",
  "Webhook": "Webhook",
  "Webhooks": "Webhook",
  "Steer": "引导",
  "Query": "查询",
  "On track": "按计划",
  "Behind": "滞后",
  "Manager": "管理员",
  "Machine": "主机",
  "Headers": "请求头",
  "Muse": "Muse",
  "Tailscale": "Tailscale",
  "Paperclip": "Paperclip",
  "Cursor": "Cursor",
  "Grok": "Grok",
  "Options": "选项",
  "Optional": "可选",
  "Version": "版本",
  "Versions": "版本",
  "Resend now": "立即重发",
  "Fix →": "修复 →",
  "Open →": "打开 →",
  "Review →": "审核 →",
  "Continue →": "继续 →",
  "Connect →": "连接 →",
  "Got it": "知道了",
  "No thanks": "不用了",
  "Reload": "重新加载",
  "Learn more": "了解更多",
  "Show more": "显示更多",
  "Show less": "显示更少",
  "Show all": "显示全部",
  "Show fewer": "收起",
  "New agent": "新建智能体",
  "Add agent": "添加智能体",
  "Add skill": "添加技能",
  "Add secret": "添加机密",
  "Add project": "添加项目",
  "Add task": "添加任务",
  "New task": "新建任务",
  "New goal": "新建目标",
  "New issue": "新建任务",
  "New area": "新建领域",
  "New app": "新建应用",
  "New area…": "新建领域…",
  "Edit goal": "编辑目标",
  "Pause goal": "暂停目标",
  "Clear goal": "清除目标",
  "Task list": "任务列表",
  "Task name": "任务名称",
  "Task owner": "任务负责人",
  "Task status": "任务状态",
  "Sort tasks": "排序任务",
  "Open tasks": "打开的任务",
  "No routines": "暂无例行任务",
  "Agent runs": "智能体运行",
};

const KEY_RE = {
  routine: /\broutines?\b/i,
  agent: /\bagents?\b/i,
  issue: /\bissues?\b/i,
  thread: /\bthreads?\b/i,
  run: /\bruns?\b/i,
  check: /\bchecks?\b/i,
  board: /\bboards?\b/i,
  secret: /\bsecrets?\b/i,
  token: /\btokens?\b/i,
  skill: /\bskills?\b/i,
  provider: /\bproviders?\b/i,
  workspace: /\bworkspaces?\b/i,
  approval: /\bapprovals?\b/i,
  session: /\bsessions?\b/i,
  model: /\bmodels?\b/i,
};

function fix(key, zh) {
  if (OVERRIDES[key]) return OVERRIDES[key];
  let v = zh;
  // Always-safe terminology fixes
  v = v.replace(/代币/g, "令牌").replace(/克劳德/g, "Claude");
  v = v.replace(/帐户/g, "账户").replace(/网络钩子/g, "Webhook");
  v = v.replace(/分类帐|分类账/g, "账本");
  if (/Muse/i.test(key)) v = v.replace(/沉思|缪斯/g, "Muse");
  if (/Tailscale/i.test(key)) v = v.replace(/尾鳞|尾端/g, "Tailscale");
  if (/Paperclip/i.test(key)) v = v.replace(/回形针|纸夹/g, "Paperclip");
  if (/Cursor/i.test(key) && !/pointer|mouse/i.test(key)) v = v.replace(/光标/g, "Cursor");
  if (/Grok/i.test(key)) v = v.replace(/格罗克/g, "Grok");
  if (/Slack/i.test(key)) v = v.replace(/松弛|懒散/g, "Slack");
  if (/Views?$/i.test(key)) v = v.replace(/意见/g, "视图");
  if (/Models?$/i.test(key)) v = v.replace(/型号/g, "模型");
  if (/Policy$/i.test(key)) v = v.replace(/政策/g, "策略");
  if (/Commit/i.test(key)) v = v.replace(/犯罪/g, "提交");
  if (/Branches?$/i.test(key)) v = v.replace(/分支机构/g, "分支");
  if (/Arguments?$/i.test(key)) v = v.replace(/论点/g, "参数");
  if (/Receipts?$/i.test(key)) v = v.replace(/收据/g, "回执");
  if (/Reports?ed?$/i.test(key)) v = v.replace(/报道/g, "报告");

  if (KEY_RE.routine.test(key)) {
    v = v.replace(/例行公事|例行程序|例程|套路|惯例/g, "例行任务");
    v = v.replace(/常规/g, "例行");
    v = v.replace(/日常任务/g, "例行任务");
    v = v.replace(/日常活动/g, "例行活动");
    v = v.replace(/日常动作/g, "例行操作");
    v = v.replace(/例行任务任务/g, "例行任务");
  }
  if (KEY_RE.agent.test(key) && !/proxy|代理服务器/i.test(key)) {
    v = v.replace(/代理服务器/g, "\u0000");
    v = v.replace(/子代理/g, "子智能体");
    v = v.replace(/代理人|代理商|代理/g, "智能体");
    v = v.replace(/特工/g, "智能体");
    v = v.replace(/\u0000/g, "代理服务器");
    v = v.replace(/智能体商/g, "智能体");
  }
  if (KEY_RE.issue.test(key) && !/\bissue a\b|\bissue an\b|issue a token/i.test(key)) {
    v = v.replace(/新一期/g, "新任务");
    v = v.replace(/新问题/g, "新任务");
    v = v.replace(/子问题/g, "子任务");
    v = v.replace(/问题聊天/g, "任务聊天");
    v = v.replace(/来源问题/g, "来源任务");
    v = v.replace(/问题处理/g, "任务处理");
  }
  if (KEY_RE.thread.test(key)) {
    v = v.replace(/^线$/, "线程");
    v = v.replace(/话题/g, "线程");
    v = v.replace(/^线·/, "线程·");
  }
  if (KEY_RE.run.test(key)) {
    v = v.replace(/跑步|奔跑/g, "运行");
    v = v.replace(/分类帐|分类账/g, "账本");
    v = v.replace(/运行分类账/g, "运行账本");
  }
  if (KEY_RE.check.test(key)) {
    v = v.replace(/支票/g, "检查");
    v = v.replace(/站立检查/g, "常设检查");
    if (key === "Check") v = v.replace(/查看/g, "检查");
  }
  if (KEY_RE.board.test(key)) {
    v = v.replace(/董事会/g, "看板");
  }
  if (KEY_RE.secret.test(key)) {
    v = v.replace(/秘密/g, "机密");
  }
  if (KEY_RE.token.test(key)) {
    v = v.replace(/代币/g, "令牌");
  }
  if (KEY_RE.skill.test(key)) {
    v = v.replace(/技巧/g, "技能");
  }
  if (KEY_RE.provider.test(key)) {
    v = v.replace(/供应商|提供者|提供程序/g, "提供商");
  }
  if (KEY_RE.workspace.test(key)) {
    v = v.replace(/工作空间/g, "工作区");
  }
  if (KEY_RE.approval.test(key)) {
    v = v.replace(/批准/g, "审批");
  }
  if (KEY_RE.session.test(key)) {
    v = v.replace(/会议/g, "会话");
  }
  if (KEY_RE.model.test(key)) {
    v = v.replace(/模特/g, "模型");
  }
  return v;
}

const out = {};
let dropped = 0;
for (const [key, zh] of Object.entries(raw)) {
  // Drop fragmentary strings that begin with bullet/arrow decorations.
  if (/^[·→←●•]/.test(key)) { dropped++; continue; }
  if (/^[·→←●•]/.test(zh)) { dropped++; continue; }
  // Skip strings with no Chinese characters (untranslated brand/identifier).
  if (!/[\u4e00-\u9fff]/.test(zh)) { dropped++; continue; }
  const fixed = fix(key, zh).trim();
  if (!fixed) continue;
  out[key] = fixed;
}
writeFileSync(OUTPUT, JSON.stringify(out, null, 2) + "\n");
console.log("entries in:", Object.keys(raw).length, "| out:", Object.keys(out).length, "| dropped:", dropped, "->", outputArg);
