/* 待办 WeTab 风格组件：已连接微软 To Do 走微软同步；已登录走 Cloudflare KV 云端同步；未登录使用本机 localStorage */
import { useCallback, useEffect, useRef, useState } from "react";
import { Checkbox, Select } from "antd";
import { api } from "../api/client";
import { useStore } from "../state/store";
import { Tip } from "../components/Tip";
import { WidgetIcon, useWidgetIconResolved } from "../components/WidgetIcon";
import { loadTodos, saveTodos, sortTodoItems, type TodoItem } from "../lib/storage";
import { newId } from "../lib/defaultConfig";
import type { WidgetProps } from "./registry";

interface CloudTodo {
  id: string;
  text: string;
  done: boolean;
  starred?: boolean;
  ts: number;
}

interface MsTaskItem {
  id: string;
  title: string;
  status: "notStarted" | "inProgress" | "completed" | "waitingOnOthers" | "deferred";
  importance: "low" | "normal" | "high";
}

interface MsListItem {
  id: string;
  displayName: string;
}

export function WidgetTodo(props: WidgetProps) {
  const { authed, toast } = useStore();
  const hasCustomIcon = useWidgetIconResolved(props.inst?.icon);
  const [localTodos, setLocalTodos] = useState<TodoItem[]>(() => loadTodos());
  const [cloudTodos, setCloudTodos] = useState<CloudTodo[]>([]);
  const cloudTodosRef = useRef<CloudTodo[]>([]);
  const cloudSaveSeqRef = useRef(0);
  const cloudSavingRef = useRef(0);
  const [cloudLoading, setCloudLoading] = useState(false);
  const [text, setText] = useState("");

  // Microsoft To Do 状态（仅在已配置并授权连接时启用）
  const [msConnected, setMsConnected] = useState(false);
  const [msLists, setMsLists] = useState<MsListItem[]>([]);
  const [msListId, setMsListId] = useState<string | null>(null);
  const [msListName, setMsListName] = useState<string>("Microsoft To Do");
  const [msTasks, setMsTasks] = useState<MsTaskItem[]>([]);
  const [msLoading, setMsLoading] = useState(false);
  const [msBusy, setMsBusy] = useState(false);

  const loadMsTodo = useCallback(async (targetListId?: string) => {
    setMsLoading(true);
    try {
      const [tasksRes, listsRes] = await Promise.all([
        api.msTodoTasks(targetListId),
        api.msTodoLists().catch(() => null),
      ]);
      setMsListId(tasksRes.listId);
      setMsListName(tasksRes.listName || "任务");
      setMsTasks(tasksRes.tasks || []);
      if (listsRes?.lists) setMsLists(listsRes.lists);
    } catch (e) {
      toast(`微软待办同步失败：${(e as Error).message}`, true);
    } finally {
      setMsLoading(false);
    }
  }, [toast]);

  const loadCloudTodo = useCallback(async () => {
    setCloudLoading(true);
    try {
      const res = await api.getTodos();
      if (res.todos.length === 0) {
        const cached = loadTodos();
        if (cached.length > 0) {
          const migrated: CloudTodo[] = cached.map((t) => ({ ...t, starred: Boolean(t.starred) }));
          cloudTodosRef.current = migrated;
          setCloudTodos(migrated);
          await api.putTodos(migrated);
          return;
        }
      }
      const next = res.todos || [];
      cloudTodosRef.current = next;
      setCloudTodos(next);
    } catch (e) {
      toast(`云端待办同步失败：${(e as Error).message}`, true);
    } finally {
      setCloudLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    if (!authed) {
      setMsConnected(false);
      return;
    }
    let cancelled = false;
    api.msTodoStatus()
      .then((s) => {
        if (cancelled) return;
        setMsConnected(s.connected);
        if (s.connected) {
          void loadMsTodo(s.listId || undefined);
        } else {
          void loadCloudTodo();
        }
      })
      .catch(() => {
        if (!cancelled) {
          setMsConnected(false);
          void loadCloudTodo();
        }
      });
    return () => { cancelled = true; };
  }, [authed, loadMsTodo, loadCloudTodo]);

  const syncMode: "mstodo" | "cloud" | "local" = !authed ? "local" : msConnected ? "mstodo" : "cloud";

  // 订阅 Durable Object 推送的云端待办实时更新，实现电脑/手机/MV3 扩展毫秒级同步
  useEffect(() => {
    if (syncMode !== "cloud") return;
    const onTodosUpdated = (ev: Event) => {
      if (cloudSavingRef.current > 0) return;
      const detail = (ev as CustomEvent<{ todos?: CloudTodo[] }>).detail;
      if (Array.isArray(detail?.todos)) {
        cloudTodosRef.current = detail.todos;
        setCloudTodos(detail.todos);
      }
    };
    window.addEventListener("nav:todos-updated", onTodosUpdated);
    return () => window.removeEventListener("nav:todos-updated", onTodosUpdated);
  }, [syncMode]);

  const mutateLocal = (updater: TodoItem[] | ((prev: TodoItem[]) => TodoItem[])) => {
    setLocalTodos((prev) => {
      const next = typeof updater === "function" ? updater(prev) : updater;
      saveTodos(next);
      return next;
    });
  };

  const mutateCloud = async (updater: (prev: CloudTodo[]) => CloudTodo[]) => {
    const prev = cloudTodosRef.current;
    const next = updater(prev);
    const seq = ++cloudSaveSeqRef.current;
    cloudSavingRef.current += 1;
    cloudTodosRef.current = next;
    setCloudTodos(next);
    try {
      await api.putTodos(next);
    } catch (e) {
      if (seq === cloudSaveSeqRef.current) {
        cloudTodosRef.current = prev;
        setCloudTodos(prev);
      }
      toast(`云端保存失败：${(e as Error).message}`, true);
    } finally {
      cloudSavingRef.current = Math.max(0, cloudSavingRef.current - 1);
    }
  };

  const add = async () => {
    const t = text.trim();
    if (!t) return;
    if (syncMode === "local") {
      mutateLocal((list) => [{ id: newId("t"), text: t, done: false, starred: false, ts: Date.now() }, ...list]);
      setText("");
      return;
    }
    if (syncMode === "cloud") {
      setText("");
      await mutateCloud((list) => [{ id: newId("t"), text: t, done: false, starred: false, ts: Date.now() }, ...list]);
      return;
    }
    setMsBusy(true);
    try {
      const { task } = await api.msTodoCreateTask(t, msListId || undefined);
      setMsTasks((prev) => [task, ...prev]);
      setText("");
    } catch (e) {
      toast(`添加失败：${(e as Error).message}`, true);
    } finally {
      setMsBusy(false);
    }
  };

  const toggle = async (id: string) => {
    if (syncMode === "local") {
      mutateLocal((list) => list.map((t) => (t.id === id ? { ...t, done: !t.done } : t)));
      return;
    }
    if (syncMode === "cloud") {
      await mutateCloud((list) => list.map((t) => (t.id === id ? { ...t, done: !t.done } : t)));
      return;
    }
    const target = msTasks.find((t) => t.id === id);
    if (!target) return;
    const nextStatus = target.status === "completed" ? "notStarted" : "completed";
    const prev = msTasks;
    setMsTasks((list) => list.map((t) => (t.id === id ? { ...t, status: nextStatus } : t)));
    try {
      await api.msTodoUpdateTask({ id, listId: msListId || undefined, status: nextStatus });
    } catch (e) {
      setMsTasks(prev);
      toast(`更新失败：${(e as Error).message}`, true);
    }
  };

  const toggleStar = async (id: string) => {
    if (syncMode === "local") {
      mutateLocal((list) => list.map((t) => (t.id === id ? { ...t, starred: !t.starred } : t)));
      return;
    }
    if (syncMode === "cloud") {
      await mutateCloud((list) => list.map((t) => (t.id === id ? { ...t, starred: !t.starred } : t)));
      return;
    }
    const target = msTasks.find((t) => t.id === id);
    if (!target) return;
    const nextImp = target.importance === "high" ? "normal" : "high";
    const prev = msTasks;
    setMsTasks((list) => list.map((t) => (t.id === id ? { ...t, importance: nextImp } : t)));
    try {
      await api.msTodoUpdateTask({ id, listId: msListId || undefined, importance: nextImp });
    } catch (e) {
      setMsTasks(prev);
      toast(`标星失败：${(e as Error).message}`, true);
    }
  };

  const remove = async (id: string) => {
    if (syncMode === "local") {
      mutateLocal((list) => list.filter((t) => t.id !== id));
      return;
    }
    if (syncMode === "cloud") {
      await mutateCloud((list) => list.filter((t) => t.id !== id));
      return;
    }
    const prev = msTasks;
    setMsTasks((list) => list.filter((t) => t.id !== id));
    try {
      await api.msTodoDeleteTask(id, msListId || undefined);
    } catch (e) {
      setMsTasks(prev);
      toast(`删除失败：${(e as Error).message}`, true);
    }
  };

  const clearDone = () => {
    if (syncMode === "local") mutateLocal((list) => list.filter((t) => !t.done));
    else if (syncMode === "cloud") void mutateCloud((list) => list.filter((t) => !t.done));
  };

  const switchList = async (nextId: string) => {
    const found = msLists.find((l) => l.id === nextId);
    const name = found?.displayName || "任务";
    setMsListId(nextId);
    setMsListName(name);
    try {
      await api.msTodoSelectList(nextId, name);
      await loadMsTodo(nextId);
    } catch (e) {
      toast(`切换清单失败：${(e as Error).message}`, true);
    }
  };

  const viewItems = sortTodoItems(
    syncMode === "mstodo"
      ? msTasks.map((t) => ({
          id: t.id,
          text: t.title,
          done: t.status === "completed",
          starred: t.importance === "high",
        }))
      : syncMode === "cloud"
        ? cloudTodos.map((t) => ({ id: t.id, text: t.text, done: t.done, starred: !!t.starred }))
        : localTodos.map((t) => ({ id: t.id, text: t.text, done: t.done, starred: !!t.starred })),
  );

  const doneCount = viewItems.filter((t) => t.done).length;
  const openCount = viewItems.length - doneCount;
  const syncing = syncMode === "mstodo" ? msLoading : syncMode === "cloud" ? cloudLoading : false;

  return (
    <div className="todowrap widget-todo">
      {syncMode !== "local" ? (
        <div className="todo-syncbar">
          <div className="todo-sync-left">
            {hasCustomIcon && (
              <span className="w-hdr-ico">
                <WidgetIcon icon={props.inst?.icon} name="待办" size={14} />
              </span>
            )}
            <span className="todo-sync-tag">
              {syncMode === "mstodo" ? "MS To Do" : "云端同步"}
            </span>
            {syncMode === "mstodo" ? (
              msLists.length > 0 ? (
                <Select
                  size="small"
                  variant="borderless"
                  className="todo-ms-select"
                  aria-label="选择微软待办清单"
                  value={msListId || undefined}
                  onChange={(val) => void switchList(val)}
                  popupMatchSelectWidth={false}
                  options={msLists.map((l) => ({ value: l.id, label: l.displayName }))}
                />
              ) : (
                <span className="todo-head-title">{msListName}</span>
              )
            ) : (
              <span className="todo-head-title">待办清单</span>
            )}
          </div>
          <div className="todo-sync-right">
            <span className="todo-count-text">{openCount} 项待办</span>
            <Tip title="立即同步">
              <button
                type="button"
                className="todo-sync-btn"
                onClick={() => (syncMode === "mstodo" ? void loadMsTodo(msListId || undefined) : void loadCloudTodo())}
                disabled={syncing}
              >
                {syncing ? "同步中…" : "↻ 同步"}
              </button>
            </Tip>
          </div>
        </div>
      ) : (
        <div className="todo-localhead">
          <span className="todo-local-left">
            {hasCustomIcon && (
              <span className="w-hdr-ico">
                <WidgetIcon icon={props.inst?.icon} name="待办" size={14} />
              </span>
            )}
            <span className="todo-head-title">待办清单</span>
          </span>
          <span className="todo-count-text">
            {viewItems.length === 0 ? "本机存储" : `${openCount} 待办 · ${doneCount} 完成`}
          </span>
        </div>
      )}

      <div className="todo-inputrow">
        <input
          className="todo-input"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") void add(); }}
          placeholder="添加待办…"
          aria-label="添加待办"
          maxLength={200}
          disabled={msBusy}
        />
        <button
          type="button"
          className={`todo-addbtn${text.trim() ? " active" : ""}`}
          onClick={() => void add()}
          disabled={!text.trim() || msBusy}
          aria-label="添加"
        >
          添加
        </button>
      </div>

      {viewItems.length === 0 ? (
        <div className="todo-empty-box">
          <div className="todo-empty-title">{syncing ? "正在同步待办…" : "暂无待办"}</div>
          <div className="todo-empty-sub">
            {syncMode === "mstodo"
              ? "已连接微软待办，多端实时同步"
              : syncMode === "cloud"
                ? "登录后自动多端同步"
                : "输入内容回车即添加，数据保存在本机"}
          </div>
        </div>
      ) : (
        <ul className="todo-list">
          {viewItems.map((t) => (
            <li key={t.id} className={`todo-item${t.done ? " done" : ""}${t.starred && !t.done ? " is-starred" : ""}`}>
              <Checkbox
                checked={t.done}
                onChange={() => void toggle(t.id)}
                aria-label={`完成 ${t.text}`}
              />
              <span className="t" onClick={() => void toggle(t.id)} style={{ cursor: "pointer" }}>{t.text}</span>
              <Tip title={t.starred ? "取消重要" : "标为重要（自动置顶）"}>
                <button
                  type="button"
                  className={`todo-star${t.starred ? " on" : ""}`}
                  onClick={() => void toggleStar(t.id)}
                  aria-label={t.starred ? `取消标星 ${t.text}` : `标星置顶 ${t.text}`}
                  aria-pressed={t.starred}
                >
                  {t.starred ? "★" : "☆"}
                </button>
              </Tip>
              <Tip title="删除">
                <button
                  type="button"
                  className="del"
                  onClick={() => void remove(t.id)}
                  aria-label={`删除 ${t.text}`}
                >
                  ×
                </button>
              </Tip>
            </li>
          ))}
        </ul>
      )}

      {doneCount > 0 && (
        <div className="todo-foot">
          <span>{viewItems.length} 项 · 完成 {doneCount}</span>
          {syncMode !== "mstodo" && (
            <button type="button" className="todo-clear-btn" onClick={clearDone}>
              清除已完成
            </button>
          )}
        </div>
      )}
    </div>
  );
}
