import { useCallback, useEffect, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Clock,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Zap,
} from "lucide-react";
import {
  getInboxAutopilotStatusApi,
  isTauriRuntime,
  listLocalOrcaAgentsAndModelsApi,
  removeInboxAutopilotApi,
  testInboxPrecheckApi,
  toggleInboxAutopilotApi,
  triggerInboxAutopilotNowApi,
  upsertInboxAutopilotApi,
} from "@/services/tauriApi";
import type {
  InboxAutopilotStatus,
  OrcaAgentCatalogEntry,
  PrecheckTestResult,
} from "@/types/schema";
import { useSettingsStore } from "@/store/useSettingsStore";
import { useWorkspaceStore } from "@/store/useWorkspaceStore";

const CRON_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "*/15 * * * *", label: "每 15 分钟预检" },
  { value: "*/30 * * * *", label: "每 30 分钟预检（推荐）" },
  { value: "0 * * * *", label: "每小时整点预检" },
  { value: "0 9-19 * * 1-5", label: "工作日 9-19 点每小时" },
];

function cronShortLabel(cron: string): string {
  switch (cron.trim()) {
    case "*/15 * * * *":
      return "每 15 分钟";
    case "*/30 * * * *":
      return "每 30 分钟";
    case "0 * * * *":
      return "每小时";
    case "0 9-19 * * 1-5":
      return "工作日每小时";
    default:
      return cron;
  }
}

function formatEpochMs(ms?: number): string {
  if (!ms) return "—";
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return "—";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function runStatusMeta(status: string): {
  label: string;
  bgVar: string;
  fgVar: string;
  bdVar: string;
} {
  const s = status.trim().toLowerCase();
  if (s === "skipped_precheck") {
    return {
      label: "零 Token 跳过",
      bgVar: "var(--prism-bg-pill)",
      fgVar: "var(--prism-text-secondary)",
      bdVar: "var(--prism-border-subtle)",
    };
  }
  if (s === "completed") {
    return {
      label: "已完成",
      bgVar: "var(--prism-st-done-bg)",
      fgVar: "var(--prism-st-done-fg)",
      bdVar: "var(--prism-st-done-bd)",
    };
  }
  if (s === "running" || s === "queued" || s === "dispatching") {
    return {
      label: "执行中",
      bgVar: "var(--prism-st-progress-bg)",
      fgVar: "var(--prism-st-progress-fg)",
      bdVar: "var(--prism-st-progress-bd)",
    };
  }
  if (s === "failed" || s === "dispatch_failed" || s === "error") {
    return {
      label: "失败",
      bgVar: "var(--prism-st-blocked-bg)",
      fgVar: "var(--prism-st-blocked-fg)",
      bdVar: "var(--prism-st-blocked-bd)",
    };
  }
  return {
    label: status || "未知",
    bgVar: "var(--prism-bg-pill)",
    fgVar: "var(--prism-text-muted)",
    bdVar: "var(--prism-border-subtle)",
  };
}

export function AutopilotHostingCard() {
  const workspacePath = useWorkspaceStore((s) => s.workspacePath);
  const workspaceName = useWorkspaceStore((s) => s.snapshot?.config.name ?? "");
  const globalInboxDir = useSettingsStore((s) => s.storage.globalInboxDir);
  const customOrcaCli = useSettingsStore((s) => s.sync.orcaCliPath);
  const preferredAgent = useSettingsStore((s) => s.sync.preferredAgent);

  const [status, setStatus] = useState<InboxAutopilotStatus | null>(null);
  const [agents, setAgents] = useState<OrcaAgentCatalogEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const [triggerCron, setTriggerCron] = useState("*/30 * * * *");
  const [providerAgent, setProviderAgent] = useState(preferredAgent || "antigravity");
  const [includeGlobalInbox, setIncludeGlobalInbox] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);

  const [precheckResult, setPrecheckResult] = useState<PrecheckTestResult | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const hasGlobalInbox = Boolean(globalInboxDir.trim());
  const managed = status?.managed ?? null;
  const activeInOrca = Boolean(managed && !managed.orphanedInOrca);

  const hydrate = useCallback(
    async (silent = false) => {
      if (!isTauriRuntime() || !workspacePath) {
        setStatus(null);
        return;
      }
      if (!silent) setLoading(true);
      try {
        const [st, agentList] = await Promise.all([
          getInboxAutopilotStatusApi({
            workspacePath,
            globalInboxDir: globalInboxDir.trim() || null,
            customOrcaCli: customOrcaCli.trim() || null,
          }),
          listLocalOrcaAgentsAndModelsApi(customOrcaCli.trim() || undefined).catch(
            () => [] as OrcaAgentCatalogEntry[]
          ),
        ]);
        setStatus(st);
        setAgents(agentList);
        if (st.managed) {
          setTriggerCron(st.managed.triggerCron || "*/30 * * * *");
          setProviderAgent(st.managed.providerAgent || preferredAgent || "antigravity");
          setIncludeGlobalInbox(Boolean(st.managed.includeGlobalInbox && hasGlobalInbox));
        } else if (agentList.length > 0) {
          const def =
            agentList.find((a) => a.id === preferredAgent) ??
            agentList.find((a) => a.isDefault) ??
            agentList[0];
          if (def) setProviderAgent(def.id);
        }
      } catch (err) {
        setNotice({
          ok: false,
          text: err instanceof Error ? err.message : String(err),
        });
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [customOrcaCli, globalInboxDir, hasGlobalInbox, preferredAgent, workspacePath]
  );

  useEffect(() => {
    void hydrate(false);
  }, [hydrate]);

  useEffect(() => {
    if (!hasGlobalInbox && includeGlobalInbox) {
      setIncludeGlobalInbox(false);
    }
  }, [hasGlobalInbox, includeGlobalInbox]);

  const handleUpsert = async () => {
    if (!workspacePath) return;
    setBusyAction("upsert");
    setNotice(null);
    try {
      const next = await upsertInboxAutopilotApi({
        workspacePath,
        workspaceName: workspaceName || null,
        includeGlobalInbox: hasGlobalInbox && includeGlobalInbox,
        globalInboxDir: hasGlobalInbox ? globalInboxDir.trim() : null,
        triggerCron,
        providerAgent: providerAgent.trim() || null,
        precheckTimeoutSecs: 30,
        customOrcaCli: customOrcaCli.trim() || null,
      });
      setStatus(next);
      setNotice({
        ok: true,
        text: activeInOrca
          ? "已更新后台托管配置与 Precheck 预检脚本"
          : "已向 Orca 注册后台托管任务，无新文件时零 Token 秒退",
      });
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggle = async () => {
    if (!workspacePath || !activeInOrca || !managed) return;
    const nextEnabled = !managed.enabled;
    setBusyAction("toggle");
    setNotice(null);
    try {
      const next = await toggleInboxAutopilotApi({
        workspacePath,
        enabled: nextEnabled,
        globalInboxDir: hasGlobalInbox ? globalInboxDir.trim() : null,
        customOrcaCli: customOrcaCli.trim() || null,
      });
      setStatus(next);
      setNotice({
        ok: true,
        text: nextEnabled ? "已恢复后台定时预检托管" : "已暂停后台托管（任务保留在 Orca 中）",
      });
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleRemove = async () => {
    if (!workspacePath || !managed) return;
    setBusyAction("remove");
    setNotice(null);
    try {
      const next = await removeInboxAutopilotApi({
        workspacePath,
        globalInboxDir: hasGlobalInbox ? globalInboxDir.trim() : null,
        customOrcaCli: customOrcaCli.trim() || null,
      });
      setStatus(next);
      setPrecheckResult(null);
      setNotice({
        ok: true,
        text: "已移除后台托管任务并清理预检脚本（不会删除项目或收件箱文件）",
      });
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleTestPrecheck = async () => {
    if (!workspacePath) return;
    setBusyAction("test");
    setNotice(null);
    try {
      const res = await testInboxPrecheckApi({
        workspacePath,
        includeGlobalInbox: hasGlobalInbox && includeGlobalInbox,
        globalInboxDir: hasGlobalInbox ? globalInboxDir.trim() : null,
      });
      setPrecheckResult(res);
      setNotice({
        ok: true,
        text: res.wouldTrigger
          ? `Precheck 返回 exit 0（耗时 ${res.durationMs}ms）：检测到 ${res.pendingFiles.length} 份新文件，下次定时将放行处理`
          : `Precheck 返回 exit ${res.exitCode}（耗时 ${res.durationMs}ms）：无待处理新文件，下次定时将零 Token 跳过`,
      });
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleRunNow = async () => {
    if (!workspacePath || !activeInOrca) return;
    setBusyAction("run");
    setNotice(null);
    try {
      const next = await triggerInboxAutopilotNowApi({
        workspacePath,
        globalInboxDir: hasGlobalInbox ? globalInboxDir.trim() : null,
        customOrcaCli: customOrcaCli.trim() || null,
      });
      setStatus(next);
      setNotice({
        ok: true,
        text: "已提交一次跳过 Precheck 的立即试跑，稍后可点右上刷新查看运行结果",
      });
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusyAction(null);
    }
  };

  // 计算顶部状态徽章
  const badge = (() => {
    if (!isTauriRuntime()) {
      return {
        label: "仅桌面版可用",
        bg: "var(--prism-bg-pill)",
        fg: "var(--prism-text-muted)",
        bd: "var(--prism-border-subtle)",
      };
    }
    if (!workspacePath) {
      return {
        label: "未打开项目",
        bg: "var(--prism-bg-pill)",
        fg: "var(--prism-text-muted)",
        bd: "var(--prism-border-subtle)",
      };
    }
    if (status && (!status.orcaCliAvailable || !status.orcaRuntimeReady)) {
      return {
        label: "Orca 未就绪",
        bg: "var(--prism-st-blocked-bg)",
        fg: "var(--prism-st-blocked-fg)",
        bd: "var(--prism-st-blocked-bd)",
      };
    }
    if (managed?.orphanedInOrca) {
      return {
        label: "Orca 记录已失联",
        bg: "var(--prism-st-progress-bg)",
        fg: "var(--prism-st-progress-fg)",
        bd: "var(--prism-st-progress-bd)",
      };
    }
    if (managed && managed.enabled) {
      return {
        label: `运行中 · ${cronShortLabel(managed.triggerCron)}`,
        bg: "var(--prism-st-done-bg)",
        fg: "var(--prism-st-done-fg)",
        bd: "var(--prism-st-done-bd)",
      };
    }
    if (managed && !managed.enabled) {
      return {
        label: "已暂停",
        bg: "var(--prism-st-progress-bg)",
        fg: "var(--prism-st-progress-fg)",
        bd: "var(--prism-st-progress-bd)",
      };
    }
    return {
      label: "未开启",
      bg: "var(--prism-bg-pill)",
      fg: "var(--prism-text-muted)",
      bd: "var(--prism-border-subtle)",
    };
  })();

  const pendingCount = status?.pendingFiles.length ?? 0;
  const runtimeBlocked = !isTauriRuntime() || !workspacePath || !status?.orcaRuntimeReady;
  const anyBusy = Boolean(busyAction);

  return (
    <div
      className="flex w-full min-w-0 flex-col gap-2.5 rounded-xl border p-3.5"
      style={{
        borderColor: "var(--prism-border-default)",
        backgroundColor: "var(--prism-bg-card)",
      }}
    >
      {/* 标题与状态 */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <Clock
              className="h-3.5 w-3.5 shrink-0"
              style={{ color: "var(--prism-accent)" }}
              aria-hidden="true"
            />
            <span
              className="text-xs font-semibold"
              style={{ color: "var(--prism-text-primary)" }}
            >
              后台无人值守收件托管（Orca Precheck）
            </span>
          </div>
          <div
            className="mt-0.5 text-[10.5px] leading-relaxed"
            style={{ color: "var(--prism-text-muted)" }}
          >
            通过 Orca 原生定时预检脚本轮询收件箱：没新文件秒退零 Token；检测到新文件才唤醒项目独立 Agent 生成待审草稿（不改正式节点、不打扰 Bot 主聊）。
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <span
            role="status"
            aria-atomic="true"
            className="whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-medium"
            style={{
              borderColor: badge.bd,
              backgroundColor: badge.bg,
              color: badge.fg,
            }}
          >
            {badge.label}
          </span>
          <button
            type="button"
            disabled={loading || !isTauriRuntime() || !workspacePath}
            onClick={() => void hydrate(false)}
            aria-label="刷新后台托管状态"
            title="刷新托管状态与运行历史"
            className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md border hover:opacity-85 disabled:opacity-45"
            style={{
              borderColor: "var(--prism-border-subtle)",
              backgroundColor: "var(--prism-bg-pill)",
              color: "var(--prism-text-secondary)",
            }}
          >
            <RefreshCw
              className={loading ? "h-3 w-3 animate-spin" : "h-3 w-3"}
              aria-hidden="true"
            />
          </button>
        </div>
      </div>

      {/* 诊断提示 */}
      {status?.diagnostic && (
        <div
          role="alert"
          className="break-words rounded-lg border px-2.5 py-2 text-[11px] leading-snug"
          style={{
            borderColor: "var(--prism-st-blocked-bd)",
            backgroundColor: "var(--prism-st-blocked-bg)",
            color: "var(--prism-st-blocked-fg)",
          }}
        >
          {status.diagnostic}
        </div>
      )}

      {/* 当前待处理提示条 */}
      {workspacePath && (
        <div
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-[11px]"
          style={{
            borderColor:
              pendingCount > 0
                ? "var(--prism-st-progress-bd)"
                : "var(--prism-border-subtle)",
            backgroundColor:
              pendingCount > 0
                ? "var(--prism-st-progress-bg)"
                : "var(--prism-bg-input)",
            color:
              pendingCount > 0
                ? "var(--prism-st-progress-fg)"
                : "var(--prism-text-secondary)",
          }}
        >
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>
              {pendingCount === 0
                ? "当前监控目录待处理新文件：0 份 → 下次预检将零 Token 跳过"
                : `当前监控目录待处理新文件：${pendingCount} 份 → 下次预检将放行处理`}
            </span>
          </span>
          {managed?.nextRunAt && managed.enabled && (
            <span
              className="font-mono-heading shrink-0 text-[10px]"
              style={{ color: "var(--prism-text-muted)" }}
            >
              下次：{formatEpochMs(managed.nextRunAt)}
            </span>
          )}
        </div>
      )}

      {/* 频率与 Agent 配置 */}
      <div className="grid w-full min-w-0 grid-cols-1 gap-2.5 sm:grid-cols-2">
        <label className="flex w-full min-w-0 flex-col gap-1">
          <span
            className="text-[11px] font-medium"
            style={{ color: "var(--prism-text-secondary)" }}
          >
            预检巡检频率
          </span>
          <select
            value={triggerCron}
            onChange={(e) => setTriggerCron(e.target.value)}
            className="prism-input h-8 w-full min-w-0 px-2.5 text-xs"
          >
            {CRON_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>

        <label className="flex w-full min-w-0 flex-col gap-1">
          <span
            className="text-[11px] font-medium"
            style={{ color: "var(--prism-text-secondary)" }}
          >
            有新文件时唤醒的 Agent
          </span>
          <select
            value={providerAgent}
            onChange={(e) => setProviderAgent(e.target.value)}
            className="prism-input h-8 w-full min-w-0 px-2.5 text-xs"
          >
            {agents.length > 0 ? (
              agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name || a.id} ({a.id})
                </option>
              ))
            ) : (
              <option value={providerAgent}>{providerAgent}</option>
            )}
          </select>
        </label>
      </div>

      {/* 是否联动全局收件箱 */}
      <label
        className={[
          "flex items-start gap-2 text-[11px]",
          hasGlobalInbox ? "cursor-pointer" : "cursor-not-allowed opacity-60",
        ].join(" ")}
        style={{ color: "var(--prism-text-secondary)" }}
      >
        <input
          type="checkbox"
          disabled={!hasGlobalInbox}
          checked={hasGlobalInbox && includeGlobalInbox}
          onChange={(e) => setIncludeGlobalInbox(e.target.checked)}
          className="mt-0.5 shrink-0"
        />
        <span className="min-w-0 break-words leading-snug">
          同时预检全局收件箱目录
          {hasGlobalInbox ? (
            <span
              className="font-mono-heading ml-1 text-[10px]"
              style={{ color: "var(--prism-text-muted)" }}
            >
              ({globalInboxDir})
            </span>
          ) : (
            <span className="ml-1 text-[10px]" style={{ color: "var(--prism-text-muted)" }}>
              （上方尚未配置全局收件箱目录）
            </span>
          )}
        </span>
      </label>

      {/* 操作按钮栏 */}
      <div className="flex flex-wrap items-center gap-2 pt-0.5">
        <button
          type="button"
          disabled={runtimeBlocked || anyBusy}
          onClick={() => void handleUpsert()}
          className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-[11.5px] font-semibold hover:opacity-92 disabled:cursor-not-allowed disabled:opacity-45"
          style={{
            backgroundColor: "var(--prism-accent)",
            color: "var(--prism-accent-fg)",
          }}
        >
          {busyAction === "upsert" ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          <span>{activeInOrca ? "保存并更新托管" : "一键注册后台托管"}</span>
        </button>

        {activeInOrca && managed && (
          <button
            type="button"
            disabled={anyBusy}
            onClick={() => void handleToggle()}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-[11.5px] font-medium hover:opacity-90 disabled:opacity-45"
            style={{
              borderColor: "var(--prism-border-default)",
              backgroundColor: "var(--prism-bg-pill)",
              color: "var(--prism-text-primary)",
            }}
          >
            {busyAction === "toggle" ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : managed.enabled ? (
              <Pause className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{managed.enabled ? "暂停托管" : "恢复托管"}</span>
          </button>
        )}

        <button
          type="button"
          disabled={!isTauriRuntime() || !workspacePath || anyBusy}
          onClick={() => void handleTestPrecheck()}
          className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-[11.5px] font-medium hover:opacity-90 disabled:opacity-45"
          style={{
            borderColor: "var(--prism-border-default)",
            backgroundColor: "var(--prism-bg-pill)",
            color: "var(--prism-text-primary)",
          }}
        >
          {busyAction === "test" ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          <span>试测 Precheck（零 Token）</span>
        </button>

        {managed && (
          <button
            type="button"
            disabled={anyBusy}
            onClick={() => void handleRemove()}
            className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border px-2.5 text-[11.5px] hover:opacity-90 disabled:opacity-45"
            style={{
              borderColor: "var(--prism-border-subtle)",
              color: "var(--prism-text-muted)",
            }}
          >
            {busyAction === "remove" ? (
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
            ) : (
              <Trash2 className="h-3 w-3" aria-hidden="true" />
            )}
            <span>移除托管</span>
          </button>
        )}
      </div>

      {/* 反馈条 */}
      {notice && (
        <div
          role={notice.ok ? "status" : "alert"}
          aria-atomic="true"
          className="break-words rounded-lg border px-2.5 py-2 text-[11px] leading-snug"
          style={{
            borderColor: notice.ok
              ? "var(--prism-st-done-bd)"
              : "var(--prism-st-blocked-bd)",
            backgroundColor: notice.ok
              ? "var(--prism-st-done-bg)"
              : "var(--prism-st-blocked-bg)",
            color: notice.ok
              ? "var(--prism-st-done-fg)"
              : "var(--prism-st-blocked-fg)",
          }}
        >
          {notice.text}
        </div>
      )}

      {/* 最近一次 Precheck 试测详情 */}
      {precheckResult && (
        <div
          className="flex flex-col gap-1 rounded-lg border px-2.5 py-2 text-[10.5px]"
          style={{
            borderColor: "var(--prism-border-subtle)",
            backgroundColor: "var(--prism-bg-input)",
            color: "var(--prism-text-secondary)",
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium" style={{ color: "var(--prism-text-primary)" }}>
              本地预检结果：exit {precheckResult.exitCode}（
              {precheckResult.wouldTrigger ? "放行触发" : "零 Token 跳过"}）
            </span>
            <span className="font-mono-heading" style={{ color: "var(--prism-text-muted)" }}>
              {precheckResult.durationMs} ms
            </span>
          </div>
          {precheckResult.stdout && (
            <div className="font-mono-heading break-all" style={{ color: "var(--prism-text-muted)" }}>
              输出：{precheckResult.stdout}
            </div>
          )}
          {precheckResult.stderr && (
            <div className="font-mono-heading break-all" style={{ color: "var(--prism-st-blocked-fg)" }}>
              错误：{precheckResult.stderr}
            </div>
          )}
        </div>
      )}

      {/* 高级信息与手动试跑（默认折叠） */}
      <div>
        <button
          type="button"
          onClick={() => setAdvancedOpen((v) => !v)}
          className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium"
          style={{ color: "var(--prism-text-secondary)" }}
        >
          {advancedOpen ? (
            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          <span>高级信息与手动试跑</span>
        </button>

        {advancedOpen && (
          <div
            className="mt-2 flex w-full min-w-0 flex-col gap-2 rounded-lg border p-2.5 text-[10.5px]"
            style={{
              borderColor: "var(--prism-border-subtle)",
              backgroundColor: "var(--prism-bg-input)",
              color: "var(--prism-text-secondary)",
            }}
          >
            <div>
              <div className="mb-0.5 font-medium" style={{ color: "var(--prism-text-primary)" }}>
                监控收件箱目录
              </div>
              <div className="font-mono-heading break-all" style={{ color: "var(--prism-text-muted)" }}>
                {(precheckResult?.watchDirs ?? managed?.watchDirs ?? (workspacePath ? [`${workspacePath}\\inbox`] : [])).join(" ; ") || "—"}
              </div>
            </div>

            {(managed?.precheckCommand || precheckResult?.commandPreview) && (
              <div>
                <div className="mb-0.5 font-medium" style={{ color: "var(--prism-text-primary)" }}>
                  Precheck 命令
                </div>
                <code
                  className="font-mono-heading block break-all rounded border px-2 py-1 text-[10px]"
                  style={{
                    borderColor: "var(--prism-border-subtle)",
                    backgroundColor: "var(--prism-bg-code)",
                    color: "var(--prism-text-secondary)",
                  }}
                >
                  {managed?.precheckCommand ?? precheckResult?.commandPreview}
                </code>
              </div>
            )}

            {activeInOrca && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                <span className="min-w-0 flex-1 text-[10.5px]" style={{ color: "var(--prism-text-muted)" }}>
                  注意：手动试跑会跳过 Precheck，直接调用一次所选 Agent。
                </span>
                <button
                  type="button"
                  disabled={anyBusy}
                  onClick={() => void handleRunNow()}
                  className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md border px-2.5 text-[11px] font-medium hover:opacity-90 disabled:opacity-45"
                  style={{
                    borderColor: "var(--prism-border-default)",
                    backgroundColor: "var(--prism-bg-card)",
                    color: "var(--prism-text-primary)",
                  }}
                >
                  {busyAction === "run" ? (
                    <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                  ) : (
                    <Zap className="h-3 w-3" aria-hidden="true" />
                  )}
                  <span>跳过预检立即试跑一次</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* 最近运行记录 */}
      {managed && (
        <div className="flex flex-col gap-1.5 pt-0.5">
          <div className="flex items-center justify-between gap-2">
            <span
              className="text-[11px] font-semibold"
              style={{ color: "var(--prism-text-secondary)" }}
            >
              最近运行记录（最多 6 条）
            </span>
            <span
              className="font-mono-heading text-[10px]"
              style={{ color: "var(--prism-text-placeholder)" }}
            >
              任务 ID：{managed.automationId.slice(0, 8)}…
            </span>
          </div>

          {(status?.recentRuns.length ?? 0) === 0 ? (
            <div
              className="rounded-lg border border-dashed px-3 py-3 text-center text-[10.5px]"
              style={{
                borderColor: "var(--prism-border-subtle)",
                color: "var(--prism-text-muted)",
              }}
            >
              暂无运行记录，等待首个定时周期或手动试跑。
            </div>
          ) : (
            <div className="flex flex-col gap-1">
              {status!.recentRuns.map((run) => {
                const meta = runStatusMeta(run.status);
                return (
                  <div
                    key={run.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-[10.5px]"
                    style={{
                      borderColor: "var(--prism-border-subtle)",
                      backgroundColor: "var(--prism-bg-input)",
                    }}
                  >
                    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                      <span
                        className="shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] font-medium"
                        style={{
                          borderColor: meta.bdVar,
                          backgroundColor: meta.bgVar,
                          color: meta.fgVar,
                        }}
                      >
                        {meta.label}
                      </span>
                      <span
                        className="font-mono-heading shrink-0"
                        style={{ color: "var(--prism-text-muted)" }}
                      >
                        {formatEpochMs(run.startedAt ?? run.scheduledFor)}
                      </span>
                      {run.summary && (
                        <span
                          className="min-w-0 truncate"
                          style={{ color: "var(--prism-text-secondary)" }}
                          title={run.summary}
                        >
                          {run.summary}
                        </span>
                      )}
                      {run.error && (
                        <span
                          className="min-w-0 break-words"
                          style={{ color: "var(--prism-st-blocked-fg)" }}
                        >
                          {run.error}
                        </span>
                      )}
                    </div>
                    <span
                      className="shrink-0 text-[10px]"
                      style={{ color: "var(--prism-text-placeholder)" }}
                    >
                      {run.trigger === "manual" ? "手动" : "定时"}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
