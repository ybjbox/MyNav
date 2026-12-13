import React, { Suspense, lazy, useCallback, useMemo, useState, useEffect } from "react";
import {
  DndContext, DragOverlay, PointerSensor, closestCenter, useSensor, useSensors,
  type CollisionDetection, type DragEndEvent, type DragMoveEvent, type DragStartEvent,
} from "@dnd-kit/core";
import { SortableContext, rectSortingStrategy, useSortable, arrayMove } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";

import { AppStoreProvider, useStore } from "./state/store";
import { Hero } from "./components/Hero";
import { ContextMenu, type MenuItem } from "./components/ContextMenu";
import { isFolder, FolderPopup } from "./components/ServiceCard";
import { AlertBar } from "./components/AlertBar";
import { ServiceCard } from "./components/ServiceCard";
import { SideRail } from "./components/SideRail";
import { WidgetsSection, WidgetDragPreview } from "./widgets/WidgetsSection";
import type { SettingsTab } from "./components/SettingsDrawer";
import type { GroupDialogState } from "./components/GroupModal";
import {
  IconGrip, IconPlus, IconEdit, IconCheck, IconActivity, IconExternalLink,
  IconCopy, IconFolder, IconImage, IconRefresh, IconSearch, IconTrash, IconWarn, IconX,
} from "./components/icons";

const LazyAntdShell = lazy(() => import("./components/AntdShell"));
const LazyTrendModal = lazy(() => import("./components/TrendModal").then((m) => ({ default: m.TrendModal })));
const LazyAlertsDrawer = lazy(() => import("./components/AlertsDrawer").then((m) => ({ default: m.AlertsDrawer })));
const LazySettingsDrawer = lazy(() => import("./components/SettingsDrawer").then((m) => ({ default: m.SettingsDrawer })));
const LazyLoginModal = lazy(() => import("./components/LoginModal").then((m) => ({ default: m.LoginModal })));
const LazyEditServiceModal = lazy(() => import("./components/EditServiceModal").then((m) => ({ default: m.EditServiceModal })));
const LazyGroupModal = lazy(() => import("./components/GroupModal").then((m) => ({ default: m.GroupModal })));
const LazyAiDiagnoseModal = lazy(() => import("./components/AiDiagnoseModal").then((m) => ({ default: m.AiDiagnoseModal })));
const LazyIconLibraryModal = lazy(() => import("./components/IconLibraryModal").then((m) => ({ default: m.IconLibraryModal })));
import { manifestOf, widgetRegistry } from "./widgets/registry";
import { cloneConfig, newId } from "./lib/defaultConfig";
import { resolveSearchAction } from "./lib/navInteraction";
import { describeNetworkSource, resolveAltServiceUrl, resolveServiceUrl } from "./lib/networkMode";
import { addSearchHistory } from "./lib/storage";
import type { Group, ServiceItem, NavConfig, SearchEngine, ServiceStatus, WidgetInstance, WidgetSize, WidgetType } from "./types";

type StatusInfo = Omit<ServiceStatus, "name">;

export default function App() {
  return (
    <AppStoreProvider>
      <AppInner />
    </AppStoreProvider>
  );
}

function AppInner() {
  const { ready, authed, config, admin, setAdmin, snapshot, saveConfig, toast, effectiveNet, networkPref, setNetworkPref, netSource, netDetecting } = useStore();
  const isLan = effectiveNet === "lan";
  const [loginOpen, setLoginOpen] = useState(false);
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [alertsEverOpened, setAlertsEverOpened] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab | null>(null);
  const [trendDevice, setTrendDevice] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ groupId: string; item: ServiceItem | null; parentFolderId?: string } | null>(null);
  const [groupDialog, setGroupDialog] = useState<GroupDialogState | null>(null);
  const [discardAdminOpen, setDiscardAdminOpen] = useState(false);
  const [ctx, setCtx] = useState<{ x: number; y: number; groupId: string; item: ServiceItem; parentFolderId?: string } | null>(null);
  const [widgetCtx, setWidgetCtx] = useState<{ x: number; y: number; inst: WidgetInstance } | null>(null);
  const [widgetIconTargetId, setWidgetIconTargetId] = useState<string | null>(null);
  const [folderPopId, setFolderPopId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [activeEngine, setActiveEngine] = useState<SearchEngine | null>(null);
  const [activeTab, setActiveTab] = useState<string>("home");
  const pendingEditRef = React.useRef(false);
  const pendingEditTargetRef = React.useRef<{ groupId: string; item: ServiceItem | null; parentFolderId?: string } | null>(null);
  const pendingWidgetIconIdRef = React.useRef<string | null>(null);

  const openAlerts = useCallback(() => {
    setAlertsEverOpened(true);
    setAlertsOpen(true);
  }, []);

  React.useEffect(() => {
    if (authed && pendingEditRef.current) {
      pendingEditRef.current = false;
      setAdmin(true);
    }
    if (authed && pendingEditTargetRef.current) {
      const target = pendingEditTargetRef.current;
      pendingEditTargetRef.current = null;
      setEditing(target);
    }
    if (authed && pendingWidgetIconIdRef.current) {
      const wId = pendingWidgetIconIdRef.current;
      pendingWidgetIconIdRef.current = null;
      setWidgetIconTargetId(wId);
    }
  }, [authed, setAdmin]);

  React.useEffect(() => {
    const onOpenAi = () => setAiOpen(true);
    const onOpenLogin = () => setLoginOpen(true);
    window.addEventListener("nav:open-ai", onOpenAi);
    window.addEventListener("nav:open-login", onOpenLogin);
    return () => {
      window.removeEventListener("nav:open-ai", onOpenAi);
      window.removeEventListener("nav:open-login", onOpenLogin);
    };
  }, []);

  /* 支持小组件与弹窗一键跳转至指定设置页签 */
  useEffect(() => {
    const onOpenSettings = (e: Event) => {
      const tab = (e as CustomEvent<{ tab?: SettingsTab }>).detail?.tab || "general";
      setAiOpen(false);
      setSettingsTab(tab);
    };
    window.addEventListener("nav:open-settings", onOpenSettings);
    return () => window.removeEventListener("nav:open-settings", onOpenSettings);
  }, []);

  /* 编辑模式草稿（进入编辑模式时从当前配置复制） */
  const [draft, setDraft] = useState<NavConfig | null>(null);
  React.useEffect(() => {
    if (admin && !draft) setDraft(cloneConfig(config));
    if (!admin && draft) setDraft(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [admin, config]);
  const dirty = !!draft && JSON.stringify(draft) !== JSON.stringify(config);

  React.useEffect(() => {
    if (!(admin && dirty)) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [admin, dirty]);

  const ctxItems = (item: ServiceItem, groupId: string, parentFolderId?: string): MenuItem[] => {
    const folder = isFolder(item);
    const items: MenuItem[] = [];
    if (!folder) {
      const primaryUrl = resolveServiceUrl(item, isLan);
      const alt = resolveAltServiceUrl(item, isLan);
      items.push({ key: 'open', label: '新标签打开', icon: <IconExternalLink size={13} />, onSelect: () => window.open(primaryUrl, '_blank', 'noopener') });
      if (alt) {
        items.push({ key: 'open-alt', label: `用${alt.targetLabel}地址打开`, icon: <IconExternalLink size={13} />, onSelect: () => window.open(alt.url, '_blank', 'noopener') });
      }
      items.push({ key: 'copy', label: '复制链接', icon: <IconCopy size={13} />, onSelect: () => { navigator.clipboard.writeText(primaryUrl).then(() => toast('链接已复制')).catch(() => toast('复制失败，请检查浏览器剪贴板权限', true)); } });
    } else {
      items.push({ key: 'openf', label: '打开文件夹', icon: <IconFolder size={13} />, onSelect: () => setFolderPopId(item.id) });
    }
    const resolvedParentId =
      parentFolderId ??
      cfg.groups
        .find((g) => g.id === groupId)
        ?.services.find((sv) => sv.children?.some((c) => c.id === item.id))?.id;
    items.push({
      key: 'edit',
      label: folder ? '编辑文件夹' : '编辑卡片',
      icon: <IconEdit size={13} />,
      dividerBefore: true,
      onSelect: () => {
        if (authed) {
          setEditing({ groupId, item, parentFolderId: resolvedParentId });
        } else {
          pendingEditTargetRef.current = { groupId, item, parentFolderId: resolvedParentId };
          setLoginOpen(true);
        }
      },
    });
    if ((draft && admin) || authed) {
      items.push({
        key: 'del',
        label: '删除',
        icon: <IconTrash size={13} />,
        danger: true,
        onSelect: () => requestDeleteService(groupId, item, resolvedParentId),
      });
    }
    return items;
  };

  const finishAdmin = async () => {
    if (draft && dirty) {
      try {
        await saveConfig(draft);
      } catch (e) {
        toast(`保存失败：${(e as Error).message}`, true);
        return;
      }
    }
    setDraft(null);
    setAdmin(false);
  };

  /* 拖拽 */
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 3 } }));
  const [dragType, setDragType] = useState<"group" | "service" | "widget" | null>(null);
  const [activeWidgetId, setActiveWidgetId] = useState<string | null>(null);
  const [activeServiceId, setActiveServiceId] = useState<string | null>(null);
  const [mergeTargetId, setMergeTargetId] = useState<string | null>(null);
  const [folderDragOut, setFolderDragOut] = useState<{
    groupId: string;
    folderId: string;
    item: ServiceItem;
    x: number;
    y: number;
  } | null>(null);

  const findMergeTarget = useCallback((activeId: string, px: number, py: number): string | null => {
    const tiles = document.querySelectorAll<HTMLElement>("[data-service-tile]");
    for (const el of tiles) {
      const key = el.dataset.serviceTile;
      if (!key || key === activeId) continue;
      const r = el.getBoundingClientRect();
      // 中心 66% 区域作为合并热区（四周各留 17% 触发排序让位）
      const padX = r.width * 0.17;
      const padY = r.height * 0.17;
      if (px >= r.left + padX && px <= r.right - padX && py >= r.top + padY && py <= r.bottom - padY) {
        return key;
      }
    }
    return null;
  }, []);

  const collisionDetection: CollisionDetection = useCallback((args) => {
    const activeData = args.active.data.current as { type?: string; isFolder?: boolean } | undefined;
    if (activeData?.type === "service" && args.pointerCoordinates) {
      const px = args.pointerCoordinates.x;
      const py = args.pointerCoordinates.y;
      if (!activeData.isFolder) {
        const hit = findMergeTarget(String(args.active.id), px, py);
        if (hit) return []; // 命中合并热区时不触发让位，保持目标图标稳在原地等待合并
      }
      const hits = closestCenter(args);
      if (hits.length > 0 && hits[0].id !== args.active.id) {
        const activeRect = args.droppableRects.get(args.active.id);
        const overRect = args.droppableRects.get(hits[0].id);
        if (activeRect && overRect) {
          const activeCX = activeRect.left + activeRect.width / 2;
          const activeCY = activeRect.top + activeRect.height / 2;
          const overCX = overRect.left + overRect.width / 2;
          const overCY = overRect.top + overRect.height / 2;
          const dx = overCX - activeCX;
          const dy = overCY - activeCY;
          const dot = (px - overCX) * dx + (py - overCY) * dy;
          if (dot < 0) return []; // 指针尚未越过目标图标中心时，阻止提前交换让位，避免目标逃跑
        }
      }
      return hits;
    }
    return closestCenter(args);
  }, [findMergeTarget]);

  const reorderFolderChild = useCallback((folderId: string, fromIdx: number, toIdx: number) => {
    if (!draft) return;
    const next = cloneConfig(draft);
    for (const g of next.groups) {
      const f = g.services.find((s) => s.id === folderId);
      if (f?.children) {
        f.children = arrayMove(f.children, fromIdx, toIdx);
        setDraft(next);
        return;
      }
    }
  }, [draft]);

  const renameFolder = useCallback((folderId: string, nextName: string) => {
    if (!draft) return;
    const trimmed = nextName.trim();
    if (!trimmed) return;
    const next = cloneConfig(draft);
    for (const g of next.groups) {
      const f = g.services.find((s) => s.id === folderId && Array.isArray(s.children));
      if (f) {
        f.name = trimmed;
        setDraft(next);
        toast(`文件夹已重命名为「${trimmed}」（点击顶部「保存」生效）`);
        return;
      }
    }
  }, [draft, toast]);

  const startDragOutFromFolder = useCallback((folder: ServiceItem, child: ServiceItem, clientX: number, clientY: number) => {
    if (!draft) return;
    const g = draft.groups.find((gr) => gr.services.some((s) => s.id === folder.id));
    if (!g) return;
    setFolderDragOut({ groupId: g.id, folderId: folder.id, item: child, x: clientX, y: clientY });
  }, [draft]);

  React.useEffect(() => {
    if (!folderDragOut) return;
    const onMove = (ev: PointerEvent) => {
      setFolderDragOut((prev) => (prev ? { ...prev, x: ev.clientX, y: ev.clientY } : null));
      const hit = findMergeTarget("", ev.clientX, ev.clientY);
      setMergeTargetId(hit);
    };
    const onUp = (ev: PointerEvent) => {
      setMergeTargetId(null);
      setFolderDragOut(null);
      if (!draft) return;
      const next = cloneConfig(draft);
      const srcG = next.groups.find((g) => g.id === folderDragOut.groupId);
      const srcFolderIdx = srcG ? srcG.services.findIndex((s) => s.id === folderDragOut.folderId) : -1;
      if (!srcG || srcFolderIdx < 0) return;

      const srcFolder = srcG.services[srcFolderIdx];
      const remaining = (srcFolder.children || []).filter((c) => c.id !== folderDragOut.item.id);
      if (remaining.length === 1) {
        // 文件夹只剩 1 个图标时自动解散为普通桌面图标
        srcG.services[srcFolderIdx] = remaining[0];
      } else {
        srcFolder.children = remaining;
      }

      // 检查是否落入某张卡片中心合并
      const mergeHit = findMergeTarget("", ev.clientX, ev.clientY);
      if (mergeHit) {
        const [tgId, tsId] = mergeHit.split("::");
        const toG = next.groups.find((g) => g.id === tgId);
        const tIdx = toG ? toG.services.findIndex((s) => s.id === tsId) : -1;
        if (toG && tIdx >= 0) {
          const target = toG.services[tIdx];
          if (target.children) {
            target.children = [...target.children, folderDragOut.item];
            toast(`已移入文件夹「${target.name}」（点击顶部「保存」生效）`);
          } else {
            toG.services[tIdx] = {
              id: newId("f"),
              name: "新建文件夹",
              url: "",
              icon: "folder",
              children: [target, folderDragOut.item],
            };
            toast("已合并为文件夹，右键可重命名（点击顶部「保存」生效）");
          }
          setDraft(next);
          return;
        }
      }

      // 否则寻找最近的桌面卡片位置插入
      const tiles = Array.from(document.querySelectorAll<HTMLElement>("[data-service-tile]"));
      let bestKey: string | null = null;
      let bestDist = Infinity;
      let insertAfter = false;
      for (const el of tiles) {
        const key = el.dataset.serviceTile;
        if (!key) continue;
        const r = el.getBoundingClientRect();
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        const d = Math.hypot(ev.clientX - cx, ev.clientY - cy);
        if (d < bestDist) {
          bestDist = d;
          bestKey = key;
          insertAfter = ev.clientX > cx;
        }
      }

      if (bestKey) {
        const [tgId, tsId] = bestKey.split("::");
        const toG = next.groups.find((g) => g.id === tgId);
        const tIdx = toG ? toG.services.findIndex((s) => s.id === tsId) : -1;
        if (toG && tIdx >= 0) {
          toG.services.splice(insertAfter ? tIdx + 1 : tIdx, 0, folderDragOut.item);
          setDraft(next);
          toast("已移出到桌面（点击顶部「保存」生效）");
          return;
        }
      }

      srcG.services.push(folderDragOut.item);
      setDraft(next);
      toast("已移出到桌面（点击顶部「保存」生效）");
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [folderDragOut, draft, findMergeTarget, toast]);

  const onDragStart = (e: DragStartEvent) => {
    const t = (e.active.data.current?.type as "group" | "service" | "widget") || null;
    setDragType(t);
    setActiveWidgetId(t === "widget" ? String(e.active.id) : null);
    setActiveServiceId(t === "service" ? String(e.active.id) : null);
    setMergeTargetId(null);
  };
  const onDragMove = (e: DragMoveEvent) => {
    const activeData = e.active.data.current as { type?: string; isFolder?: boolean } | undefined;
    if (activeData?.type !== "service" || activeData.isFolder || !draft) {
      if (mergeTargetId) setMergeTargetId(null);
      return;
    }
    const ev = e.activatorEvent as PointerEvent | MouseEvent | TouchEvent | undefined;
    let startX = 0, startY = 0;
    if (ev && "clientX" in ev) {
      startX = ev.clientX;
      startY = ev.clientY;
    } else if (ev && "touches" in ev && ev.touches[0]) {
      startX = ev.touches[0].clientX;
      startY = ev.touches[0].clientY;
    } else {
      return;
    }
    const hit = findMergeTarget(String(e.active.id), startX + e.delta.x, startY + e.delta.y);
    if (hit !== mergeTargetId) setMergeTargetId(hit);
  };
  const onDragEnd = (e: DragEndEvent) => {
    const mergeKey = mergeTargetId;
    setDragType(null);
    setActiveWidgetId(null);
    setActiveServiceId(null);
    setMergeTargetId(null);
    const { active, over } = e;
    if (!draft) return;
    const type = active.data.current?.type as string;
    if (type === "widget") {
      if (!over) return;
      const ws = draft.widgets || [];
      const oldIdx = ws.findIndex((w) => w.id === active.id);
      const newIdx = ws.findIndex((w) => w.id === over.id);
      if (oldIdx >= 0 && newIdx >= 0 && oldIdx !== newIdx) {
        setDraft({ ...draft, widgets: arrayMove(ws, oldIdx, newIdx) });
      }
      return;
    }
    if (type === "group") {
      if (!over) return;
      const oldIdx = draft.groups.findIndex((g) => g.id === active.id);
      const newIdx = draft.groups.findIndex((g) => g.id === over.id);
      if (oldIdx >= 0 && newIdx >= 0 && oldIdx !== newIdx) {
        setDraft({ ...draft, groups: arrayMove(draft.groups, oldIdx, newIdx) });
      }
    } else if (type === "service") {
      const [gId, sId] = String(active.id).split("::");
      const g = draft.groups.find((x) => x.id === gId);
      const dragged = g?.services.find((sv) => sv.id === sId);
      if (!g || !dragged) return;

      // 优先处理拖拽重叠合并（拖到普通卡片中心生成文件夹，拖到文件夹中心加入其中）
      if (mergeKey && !dragged.children) {
        const [tgId, tsId] = mergeKey.split("::");
        if (tsId && tsId !== sId) {
          const next = cloneConfig(draft);
          const fromG = next.groups.find((x) => x.id === gId);
          const toG = next.groups.find((x) => x.id === tgId);
          const moved = fromG?.services.find((sv) => sv.id === sId);
          const tIdx = toG ? toG.services.findIndex((sv) => sv.id === tsId) : -1;
          if (fromG && toG && moved && tIdx >= 0) {
            const target = toG.services[tIdx];
            fromG.services = fromG.services.filter((sv) => sv.id !== sId);
            if (target.children) {
              target.children = [...target.children, moved];
              toast(`已移入文件夹「${target.name}」（点击顶部「保存」生效）`);
            } else {
              const newFolder: ServiceItem = {
                id: newId("f"),
                name: "新建文件夹",
                url: "",
                icon: "folder",
                children: [target, moved],
              };
              const curIdx = toG.services.findIndex((sv) => sv.id === tsId);
              if (curIdx >= 0) toG.services[curIdx] = newFolder;
              toast("已合并为文件夹，右键可重命名（点击顶部「保存」生效）");
            }
            setDraft(next);
            return;
          }
        }
      }

      if (!over) return;
      const [ogId, oId] = String(over.id).split("::");
      const og = draft.groups.find((x) => x.id === ogId);
      if (!og) return;
      if (gId === ogId) {
        const oldIdx = g.services.findIndex((s) => s.id === sId);
        const newIdx = g.services.findIndex((s) => s.id === oId);
        if (oldIdx >= 0 && newIdx >= 0 && oldIdx !== newIdx) {
          const next = cloneConfig(draft);
          const ng = next.groups.find((x) => x.id === gId)!;
          ng.services = arrayMove(ng.services, oldIdx, newIdx);
          setDraft(next);
        }
      } else {
        // 跨组：移到目标卡片位置
        const next = cloneConfig(draft);
        const from = next.groups.find((x) => x.id === gId)!;
        const to = next.groups.find((x) => x.id === ogId)!;
        const item = from.services.find((s) => s.id === sId);
        if (!item) return;
        from.services = from.services.filter((s) => s.id !== sId);
        const idx = to.services.findIndex((s) => s.id === oId);
        to.services.splice(idx >= 0 ? idx : to.services.length, 0, item);
        setDraft(next);
      }
    }
  };

  /* 卡片增删改（管理模式下写入 draft；非管理模式已登录时直接持久化，匹配 WeTab 右键即编体验） */
  const saveService = async (groupId: string, item: ServiceItem) => {
    const base = draft ?? (authed ? config : null);
    if (!base) return;
    const next = cloneConfig(base);
    const targetGroup = next.groups.find((x) => x.id === groupId);
    if (!targetGroup) return;
    const parentFolderId = editing?.parentFolderId;
    let updatedInFolder = false;
    if (parentFolderId) {
      const folder = targetGroup.services.find((s) => s.id === parentFolderId && Array.isArray(s.children));
      if (folder?.children) {
        const cIdx = folder.children.findIndex((c) => c.id === item.id);
        if (cIdx >= 0) {
          folder.children[cIdx] = item;
          updatedInFolder = true;
        }
      }
    }
    if (!updatedInFolder) {
      const sameGroupIdx = targetGroup.services.findIndex((s) => s.id === item.id);
      if (sameGroupIdx >= 0) {
        // 同分组编辑保持原位
        targetGroup.services[sameGroupIdx] = item;
      } else {
        for (const g of next.groups) {
          g.services = g.services.filter((s) => s.id !== item.id);
        }
        targetGroup.services.push(item);
      }
    }
    if (draft) {
      setDraft(next);
      setEditing(null);
    } else {
      await saveConfig(next);
      setEditing(null);
    }
  };
  const deleteService = (groupId: string, id: string, parentFolderId?: string) => {
    const base = draft ?? (authed ? config : null);
    if (!base) return;
    const next = cloneConfig(base);
    const g = next.groups.find((x) => x.id === groupId);
    if (!g) return;
    if (parentFolderId) {
      const fIdx = g.services.findIndex((s) => s.id === parentFolderId && Array.isArray(s.children));
      if (fIdx >= 0) {
        const remaining = (g.services[fIdx].children || []).filter((c) => c.id !== id);
        if (remaining.length === 1) {
          g.services[fIdx] = remaining[0];
          if (folderPopId === parentFolderId) setFolderPopId(null);
        } else {
          g.services[fIdx].children = remaining;
        }
      }
    } else {
      g.services = g.services.filter((s) => s.id !== id);
      if (folderPopId === id) setFolderPopId(null);
    }
    if (draft) {
      setDraft(next);
    } else {
      saveConfig(next)
        .then(() => toast("已删除"))
        .catch((e) => toast(`删除失败：${(e as Error).message}`, true));
    }
  };
  const requestDeleteService = (groupId: string, item: ServiceItem, parentFolderId?: string) => {
    if (!parentFolderId && isFolder(item) && (item.children?.length || 0) > 0) {
      setGroupDialog({
        mode: "delete-folder",
        gid: groupId,
        itemId: item.id,
        name: item.name,
        count: item.children!.length,
      });
      return;
    }
    deleteService(groupId, item.id, parentFolderId);
  };
  const renameGroup = (gid: string) => {
    if (!draft) return;
    const g = draft.groups.find((x) => x.id === gid);
    if (g) setGroupDialog({ mode: "rename", gid, name: g.name });
  };
  const deleteGroup = (gid: string) => {
    if (!draft) return;
    const g = draft.groups.find((x) => x.id === gid);
    if (g) setGroupDialog({ mode: "delete", gid, name: g.name, count: g.services.length });
  };
  const addGroup = () => {
    if (!draft) return;
    setGroupDialog({ mode: "add" });
  };
  const confirmGroupDialog = (name?: string) => {
    if (!groupDialog) return;
    const base = draft ?? (groupDialog.mode === "delete-folder" && authed ? config : null);
    if (!base) return;
    const next = cloneConfig(base);
    if (groupDialog.mode === "add" && name) {
      next.groups.push({ id: newId("g"), name, services: [] });
    } else if (groupDialog.mode === "rename" && name) {
      const target = next.groups.find((x) => x.id === groupDialog.gid);
      if (target) target.name = name;
    } else if (groupDialog.mode === "delete") {
      next.groups = next.groups.filter((x) => x.id !== groupDialog.gid);
      if (activeTab === groupDialog.gid) setActiveTab("home");
    } else if (groupDialog.mode === "delete-folder") {
      const g = next.groups.find((x) => x.id === groupDialog.gid);
      if (g) g.services = g.services.filter((s) => s.id !== groupDialog.itemId);
      if (folderPopId === groupDialog.itemId) setFolderPopId(null);
      if (!draft) {
        setGroupDialog(null);
        saveConfig(next)
          .then(() => toast("已删除文件夹"))
          .catch((e) => toast(`删除失败：${(e as Error).message}`, true));
        return;
      }
      toast("已删除文件夹（点击顶部「保存」生效）");
    }
    setDraft(next);
    setGroupDialog(null);
  };

  /* 组件区（widget）增删/跨列/尺寸同步 */
  const updateWidgets = (fn: (ws: WidgetInstance[]) => WidgetInstance[]) => {
    if (draft) {
      const next = cloneConfig(draft);
      next.widgets = fn(next.widgets || []);
      setDraft(next);
      return;
    }
    if (!authed) return;
    const next = cloneConfig(config);
    next.widgets = fn(next.widgets || []);
    saveConfig(next).catch((e) => toast(`保存失败：${(e as Error).message}`, true));
  };
  const addWidget = (type: WidgetType, size?: WidgetSize) => {
    const m = widgetRegistry.find((x) => x.type === type);
    if (!m) return;
    const chosenSize = size ?? (m as { defaultSize?: WidgetSize }).defaultSize;
    updateWidgets((ws) => [...ws, { id: newId("w"), type, span: m.defaultSpan, ...(chosenSize ? { size: chosenSize } : {}) }]);
  };
  const removeWidget = (id: string) => updateWidgets((ws) => ws.filter((w) => w.id !== id));
  const updateWidgetIcon = (id: string, icon: string | undefined) => {
    updateWidgets((ws) =>
      ws.map((w) => {
        if (w.id !== id) return w;
        const next = { ...w };
        if (icon) next.icon = icon;
        else delete next.icon;
        return next;
      }),
    );
    const suffix = draft ? "（点击顶部「保存」生效）" : "";
    toast(icon ? `已更新小组件图标${suffix}` : `已恢复小组件默认图标${suffix}`);
  };
  const widgetCtxItems = (inst: WidgetInstance): MenuItem[] => {
    const items: MenuItem[] = [
      {
        key: "icon",
        label: inst.icon ? "更换图标（图标库）" : "设置图标（图标库）",
        icon: <IconImage size={13} />,
        onSelect: () => {
          if (authed) {
            setWidgetIconTargetId(inst.id);
          } else {
            pendingWidgetIconIdRef.current = inst.id;
            setLoginOpen(true);
          }
        },
      },
    ];
    if (authed && inst.icon) {
      items.push({
        key: "reset-icon",
        label: "恢复默认图标",
        icon: <IconRefresh size={13} />,
        onSelect: () => updateWidgetIcon(inst.id, undefined),
      });
    }
    if (authed) {
      items.push({
        key: "remove",
        label: "移除组件",
        icon: <IconTrash size={13} />,
        danger: true,
        dividerBefore: true,
        onSelect: () => removeWidget(inst.id),
      });
    }
    return items;
  };

  /* 过滤（同时检索顶层卡片与文件夹内子卡片） */
  const q = query.trim().toLowerCase();
  const flatMatches = useMemo(() => {
    if (!q) return null;
    const src = draft ?? config;
    const matchItem = (s: ServiceItem) =>
      s.name.toLowerCase().includes(q) ||
      (s.desc || "").toLowerCase().includes(q) ||
      s.url.toLowerCase().includes(q) ||
      (s.lanUrl || "").toLowerCase().includes(q);
    const out: { group: Group; item: ServiceItem; key: string; parentFolderId?: string }[] = [];
    for (const g of src.groups) {
      for (const s of g.services) {
        if (Array.isArray(s.children)) {
          if (matchItem(s)) {
            out.push({ group: g, item: s, key: `${g.id}::${s.id}` });
          }
          for (const child of s.children) {
            if (matchItem(child)) {
              out.push({ group: g, item: child, key: `${g.id}::${s.id}::${child.id}`, parentFolderId: s.id });
            }
          }
        } else if (matchItem(s)) {
          out.push({ group: g, item: s, key: `${g.id}::${s.id}` });
        }
      }
    }
    return out;
  }, [draft, config, q]);

  const statusOf = useCallback(
    (name: string) => snapshot?.services.find((s) => s.name === name),
    [snapshot],
  );

  const activeAlerts = snapshot?.alerts.filter((a) => !a.resolved_at) ?? [];

  /* 未就绪：与主界面结构一致的轻量骨架屏，避免突兀的空白长方形 */
  if (!ready) {
    return (
      <div className="app boot-skel" aria-busy="true" aria-label="正在加载">
        <div className="boot-hero">
          <div className="skel boot-clock" />
          <div className="skel boot-search" />
        </div>
        <div className="boot-bento">
          <div className="skel boot-card span2" />
          <div className="skel boot-card" />
          <div className="skel boot-card" />
          <div className="skel boot-card span2" />
        </div>
      </div>
    );
  }

  /* 全站登录墙 */
  if (!authed && !config.privacy.publicNav) {
    return (
      <div className="gate">
        <div className="gatebox">
          <div className="brand"><span className="mark"><IconActivity size={15} strokeWidth={1.8} /></span>{config.site.title}</div>
          <p style={{ color: "var(--muted)", fontSize: 14, margin: "0 0 18px" }}>此站点为私人导航页，请登录后使用。</p>
          <button type="button" className="btn primary" style={{ width: "100%", justifyContent: "center" }} onClick={() => setLoginOpen(true)}>登录</button>
        </div>
        {loginOpen && (
          <Suspense fallback={null}>
            <LazyAntdShell>
              <LazyLoginModal onClose={() => setLoginOpen(false)} />
            </LazyAntdShell>
          </Suspense>
        )}
        <Toasts />
      </div>
    );
  }

  const cfg = draft ?? config;
  const activeGroup = cfg.groups.find((g) => g.id === activeTab) || null;
  const homeGroup = cfg.groups[0] || null;
  const activeFolder = folderPopId
    ? cfg.groups.flatMap((g) => g.services).find((s) => s.id === folderPopId && Array.isArray(s.children)) || null
    : null;
  const openWidgetStore = () => {
    if (!authed) {
      setLoginOpen(true);
      return;
    }
    if (!admin) setAdmin(true);
    setSettingsTab("widgets");
  };

  const fallbackEngine = cfg.search.engines.find((e) => e.id === cfg.search.default) || cfg.search.engines[0] || null;
  const resolvedEngine = activeEngine || fallbackEngine;
  const searchEnterAction = resolveSearchAction(query, flatMatches, resolvedEngine?.name || "", isLan);
  const stageKey = q !== "" ? "search" : activeGroup ? `group-${activeGroup.id}` : "home";
  const netSourceLabel = describeNetworkSource(netSource);
  const cycleNetworkMode = () => {
    if (networkPref === "auto") {
      if (effectiveNet === "lan") {
        setNetworkPref("wan");
        toast("已切换为外网地址（再次点击恢复自动）");
      } else {
        setNetworkPref("lan");
        toast("已切换为内网地址（再次点击切外网）");
      }
      return;
    }
    if (networkPref === "lan") {
      setNetworkPref("wan");
      toast("已切换为外网地址（再次点击恢复自动）");
      return;
    }
    setNetworkPref("auto");
    toast("已恢复内外网自动识别");
  };
  const triggerWebSearch = (raw: string, eng?: SearchEngine | null) => {
    const targetEng = eng || resolvedEngine;
    const trimmed = raw.trim();
    if (!targetEng || !trimmed) return;
    window.open(targetEng.url.replace("%s", encodeURIComponent(trimmed)), "_blank", "noopener");
    addSearchHistory(trimmed, targetEng.id);
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collisionDetection}
      onDragStart={onDragStart}
      onDragMove={onDragMove}
      onDragEnd={onDragEnd}
      onDragCancel={() => { setDragType(null); setActiveWidgetId(null); setActiveServiceId(null); setMergeTargetId(null); }}
    >
      <div className="app">
        <SideRail
          groups={cfg.groups}
          activeTab={activeGroup ? activeGroup.id : "home"}
          onSelectTab={(tab) => { setActiveTab(tab); setQuery(""); window.scrollTo({ top: 0, behavior: "smooth" }); }}
          authed={authed}
          admin={admin && !!draft}
          activeAlerts={activeAlerts.length}
          onAlerts={openAlerts}
          onSettings={() => setSettingsTab("appearance")}
          onAdd={addGroup}
          showNetworkToggle
          effectiveNet={effectiveNet}
          networkPref={networkPref}
          netDetecting={netDetecting}
          netSourceLabel={netSourceLabel}
          onToggleNetwork={cycleNetworkMode}
          onToggleEdit={() => {
            if (admin && draft) {
              void finishAdmin();
            } else if (authed) {
              setAdmin(true);
            } else {
              pendingEditRef.current = true;
              setLoginOpen(true);
            }
          }}
        />

        {admin && draft && (
          <div className={`admin-pill${dirty ? " is-dirty" : ""}`} role="region" aria-label="编辑模式操作栏">
            <span className="st">
              <span className={`st-dot${dirty ? " dirty" : ""}`} aria-hidden="true" />
              <b>编辑模式</b>
              {dirty && <span className="st-sub">未保存</span>}
            </span>
            <button type="button" className="ap-btn" onClick={openWidgetStore}><IconPlus size={12} /> 组件</button>
            <button type="button" className="ap-btn" onClick={addGroup}><IconPlus size={12} /> 分组</button>
            {dirty && (
              <button type="button" className="ap-btn ghost" onClick={() => setDiscardAdminOpen(true)}>放弃</button>
            )}
            <button type="button" className="ap-btn primary" onClick={finishAdmin}><IconCheck size={12} /> 保存</button>
          </div>
        )}

        <Hero
          query={query}
          onFilter={setQuery}
          filtered={flatMatches}
          onEngineChange={setActiveEngine}
          onWebSearch={(text, eng) => triggerWebSearch(text, eng)}
        />

        <AlertBar onOpenAlerts={authed ? openAlerts : undefined} />

        <main className="wetab-stage">
          <div key={stageKey} className="wetab-stage-view">
            {q !== "" ? (
              <section className="search-results-wrap" aria-label="站内搜索结果">
                <div className="search-result-bar">
                  <div className="srb-left">
                    <span className="srb-count">
                      找到 <b>{flatMatches?.length ?? 0}</b> 项站内卡片
                    </span>
                    {searchEnterAction.hint && (
                      <span className="srb-hint">{searchEnterAction.hint}</span>
                    )}
                  </div>
                  <div className="srb-actions">
                    {resolvedEngine && (
                      <button
                        type="button"
                        className="srb-btn"
                        onClick={() => triggerWebSearch(query, resolvedEngine)}
                      >
                        <IconSearch size={12} /> 用 {resolvedEngine.name} 搜索
                      </button>
                    )}
                    <button
                      type="button"
                      className="srb-btn ghost"
                      onClick={() => setQuery("")}
                    >
                      <IconX size={12} /> 清空返回
                    </button>
                  </div>
                </div>
                <div className="grid wetab-grid">
                  {(flatMatches || []).map(({ group, item, key, parentFolderId }, i) => (
                    <ServiceTile
                      key={key}
                      groupId={group.id}
                      item={item}
                      admin={admin && !!draft}
                      sortableDisabled
                      mergeTarget={false}
                      status={item.check ? statusOf(item.name) : undefined}
                      statusOf={statusOf}
                      onOpenFolder={(f) => setFolderPopId(f.id)}
                      onContext={(e, it) => { setWidgetCtx(null); setCtx({ x: e.clientX, y: e.clientY, groupId: group.id, item: it, parentFolderId }); }}
                      onEdit={() => setEditing({ groupId: group.id, item, parentFolderId })}
                      onDelete={() => requestDeleteService(group.id, item, parentFolderId)}
                      cardStyle={{ animationDelay: `${Math.min(i * 22, 240)}ms` }}
                    />
                  ))}
                  {(!flatMatches || flatMatches.length === 0) && (
                    <div className="empty search-empty" style={{ gridColumn: "1 / -1" }}>
                      <div>未找到匹配「{query}」的站内卡片</div>
                      {resolvedEngine && (
                        <button
                          type="button"
                          className="srb-btn primary"
                          onClick={() => triggerWebSearch(query, resolvedEngine)}
                        >
                          <IconSearch size={13} /> 直接用 {resolvedEngine.name} 搜索「{query.trim()}」
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </section>
            ) : activeGroup ? (
              <GroupBlock
                group={activeGroup}
                admin={admin && !!draft}
                statusOf={statusOf}
                mergeTargetId={mergeTargetId}
                onOpenFolder={(f) => setFolderPopId(f.id)}
                onDragOutFromFolder={startDragOutFromFolder}
                onReorderFolder={reorderFolderChild}
                onRename={() => renameGroup(activeGroup.id)}
                onDelete={() => deleteGroup(activeGroup.id)}
                onAdd={() => setEditing({ groupId: activeGroup.id, item: null })}
                onEditItem={(item) => setEditing({ groupId: activeGroup.id, item })}
                onDeleteItem={(item) => requestDeleteService(activeGroup.id, item)}
                onContext={(e, item) => { setWidgetCtx(null); setCtx({ x: e.clientX, y: e.clientY, groupId: activeGroup.id, item }); }}
              />
            ) : (
              <>
                <WidgetsSection
                  widgets={cfg.widgets || []}
                  admin={admin && !!draft}
                  authed={authed}
                  onTrend={setTrendDevice}
                  onLayoutChange={(items) => {
                    updateWidgets((ws) =>
                      ws.map((w) => {
                        const hit = items.find((it) => it.id === w.id);
                        return hit ? { ...w, x: hit.x, y: hit.y, w: hit.w, h: hit.h, span: hit.w >= 6 ? 2 : 1 } : w;
                      }),
                    );
                  }}
                  onAdd={addWidget}
                  onRemove={removeWidget}
                  onCycleSize={(id, nextSize) => {
                    const wh = nextSize === "1x1" ? { w: 2, h: 2 } : nextSize === "2x1" ? { w: 4, h: 2 } : nextSize === "2x2" ? { w: 4, h: 4 } : { w: 8, h: 4 };
                    updateWidgets((ws) =>
                      ws.map((w) => (w.id === id ? { ...w, size: nextSize, w: wh.w, h: wh.h, span: wh.w >= 6 ? 2 : 1 } : w)),
                    );
                  }}
                  onUpdateWidgetData={(id, nextData) => {
                    updateWidgets((ws) =>
                      ws.map((w) => (w.id === id ? { ...w, data: nextData } : w)),
                    );
                  }}
                  onPickIcon={(inst) => {
                    if (authed) setWidgetIconTargetId(inst.id);
                    else {
                      pendingWidgetIconIdRef.current = inst.id;
                      setLoginOpen(true);
                    }
                  }}
                  onContextWidget={(e, inst) => {
                    setCtx(null);
                    setWidgetCtx({ x: e.clientX, y: e.clientY, inst });
                  }}
                  onOpenStore={openWidgetStore}
                />
                {homeGroup && (
                  <GroupBlock
                    group={homeGroup}
                    hideHeader={!admin}
                    admin={admin && !!draft}
                    statusOf={statusOf}
                    mergeTargetId={mergeTargetId}
                    onOpenFolder={(f) => setFolderPopId(f.id)}
                    onDragOutFromFolder={startDragOutFromFolder}
                    onReorderFolder={reorderFolderChild}
                    onRename={() => renameGroup(homeGroup.id)}
                    onDelete={() => deleteGroup(homeGroup.id)}
                    onAdd={() => setEditing({ groupId: homeGroup.id, item: null })}
                    onEditItem={(item) => setEditing({ groupId: homeGroup.id, item })}
                    onDeleteItem={(item) => requestDeleteService(homeGroup.id, item)}
                    onContext={(e, item) => { setWidgetCtx(null); setCtx({ x: e.clientX, y: e.clientY, groupId: homeGroup.id, item }); }}
                  />
                )}
              </>
            )}
          </div>
        </main>

        {activeFolder && (
          <FolderPopup
            item={activeFolder}
            admin={admin && !!draft}
            statusOf={statusOf}
            onClose={() => setFolderPopId(null)}
            onDragOut={startDragOutFromFolder}
            onReorder={reorderFolderChild}
            onRenameFolder={admin && draft ? renameFolder : undefined}
            onContext={(e, item) =>
              setCtx({
                x: e.clientX,
                y: e.clientY,
                groupId: cfg.groups.find((g) => g.services.some((s) => s.id === activeFolder.id))?.id || "",
                item,
                parentFolderId: activeFolder.id,
              })
            }
          />
        )}

        {ctx && (
          <ContextMenu
            x={ctx.x}
            y={ctx.y}
            onClose={() => setCtx(null)}
            items={ctxItems(ctx.item, ctx.groupId, ctx.parentFolderId)}
          />
        )}

        {widgetCtx && (
          <ContextMenu
            x={widgetCtx.x}
            y={widgetCtx.y}
            onClose={() => setWidgetCtx(null)}
            items={widgetCtxItems(widgetCtx.inst)}
          />
        )}
      </div>

      {/* 拖拽浮影（小组件与服务卡片均渲染真实实体跟随鼠标指针轨迹） */}
      <DragOverlay dropAnimation={null}>
        {dragType === "widget" && activeWidgetId ? (
          (() => {
            const w = (cfg.widgets || []).find((x) => x.id === activeWidgetId);
            return w ? <WidgetDragPreview inst={w} /> : null;
          })()
        ) : dragType === "service" && activeServiceId ? (
          (() => {
            const [gId, sId] = activeServiceId.split("::");
            const g = cfg.groups.find((x) => x.id === gId);
            const it = g?.services.find((x) => x.id === sId);
            return it ? (
              <div
                style={{
                  pointerEvents: "none",
                  transform: "scale(1.06)",
                  filter: "drop-shadow(0 18px 34px rgba(0, 0, 0, 0.45))",
                  cursor: "grabbing",
                }}
              >
                <ServiceCard item={it} status={it.check ? statusOf(it.name) : undefined} statusOf={statusOf} />
              </div>
            ) : null;
          })()
        ) : dragType ? (
          <div style={{ width: 150, height: 8, borderRadius: 4, background: "var(--accent-dim)" }} />
        ) : null}
      </DragOverlay>

      {/* 从文件夹拖出时的全局鼠标跟随浮影 */}
      {folderDragOut && (
        <div
          style={{
            position: "fixed",
            left: folderDragOut.x,
            top: folderDragOut.y,
            transform: "translate(-50%, -50%) scale(1.06)",
            pointerEvents: "none",
            zIndex: 160,
            filter: "drop-shadow(0 18px 34px rgba(0, 0, 0, 0.45))",
            cursor: "grabbing",
          }}
        >
          <ServiceCard
            item={folderDragOut.item}
            status={folderDragOut.item.check ? statusOf(folderDragOut.item.name) : undefined}
            statusOf={statusOf}
          />
        </div>
      )}

      {(settingsTab !== null || !!editing || !!groupDialog || loginOpen || !!trendDevice || alertsEverOpened || aiOpen || !!widgetIconTargetId) && (
        <Suspense fallback={null}>
          <LazyAntdShell>
            {trendDevice && <LazyTrendModal deviceId={trendDevice} onClose={() => setTrendDevice(null)} />}
            {alertsEverOpened && <LazyAlertsDrawer open={alertsOpen} onClose={() => setAlertsOpen(false)} />}
            {aiOpen && <LazyAiDiagnoseModal open={aiOpen} onClose={() => setAiOpen(false)} />}
            {settingsTab !== null && (
              <LazySettingsDrawer
                open={settingsTab !== null}
                initialTab={settingsTab ?? "appearance"}
                widgets={cfg.widgets || []}
                activeConfig={cfg}
                onAddWidget={addWidget}
                onRemoveWidget={removeWidget}
                onUpdateWidgetIcon={updateWidgetIcon}
                onSaved={(saved) => { if (admin && draft) setDraft(cloneConfig(saved)); }}
                onClose={() => setSettingsTab(null)}
              />
            )}
            {widgetIconTargetId && (() => {
              const target = (cfg.widgets || []).find((w) => w.id === widgetIconTargetId);
              if (!target) return null;
              const name = manifestOf(target.type)?.name || "小组件";
              return (
                <LazyIconLibraryModal
                  title={`设置「${name}」图标`}
                  selectedIcon={target.icon}
                  onClose={() => setWidgetIconTargetId(null)}
                  onPick={(entry) => {
                    updateWidgetIcon(target.id, `brand:${entry.slug}`);
                    setWidgetIconTargetId(null);
                  }}
                  onReset={
                    target.icon
                      ? () => {
                          updateWidgetIcon(target.id, undefined);
                          setWidgetIconTargetId(null);
                        }
                      : undefined
                  }
                />
              );
            })()}
            {loginOpen && <LazyLoginModal onClose={() => setLoginOpen(false)} />}
            {groupDialog && (
              <LazyGroupModal
                state={groupDialog}
                onClose={() => setGroupDialog(null)}
                onConfirm={confirmGroupDialog}
              />
            )}
            {discardAdminOpen && (
              <div
                className="overlay show"
                role="dialog"
                aria-modal="true"
                aria-label="放弃未保存的编辑"
                onClick={(e) => {
                  if (e.target === e.currentTarget) setDiscardAdminOpen(false);
                }}
              >
                <div className="modal" style={{ maxWidth: 380 }}>
                  <div className="modal-head">
                    <span className="t" style={{ fontSize: 15, fontWeight: 600 }}>放弃未保存的编辑？</span>
                  </div>
                  <p style={{ margin: "12px 0 18px", fontSize: 13.5, lineHeight: 1.6, color: "var(--panel-muted)" }}>
                    将还原本次编辑模式中对卡片、分组和组件的所有未保存改动，此操作无法撤销。
                  </p>
                  <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                    <button
                      type="button"
                      className="ap-btn ghost"
                      style={{ padding: "6px 14px" }}
                      onClick={() => setDiscardAdminOpen(false)}
                    >
                      继续编辑
                    </button>
                    <button
                      type="button"
                      className="ap-btn"
                      style={{ padding: "6px 14px", background: "#ef4444", color: "#fff", borderColor: "#ef4444" }}
                      onClick={() => {
                        setDraft(cloneConfig(config));
                        setDiscardAdminOpen(false);
                        toast("已放弃未保存的修改");
                      }}
                    >
                      确定放弃
                    </button>
                  </div>
                </div>
              </div>
            )}
            {editing && (draft || authed) && (
              <LazyEditServiceModal
                initial={editing.item}
                groups={(draft ?? config).groups}
                groupId={editing.groupId}
                lockTypeAndGroup={!!editing.parentFolderId}
                directPersist={!draft}
                onClose={() => setEditing(null)}
                onSave={saveService}
                onDelete={editing.item ? () => deleteService(editing.groupId, editing.item!.id, editing.parentFolderId) : undefined}
              />
            )}
          </LazyAntdShell>
        </Suspense>
      )}
      <Toasts />
    </DndContext>
  );
}

/* ---------- 分组（可排序） ---------- */
function GroupBlock(props: {
  group: Group;
  hideHeader?: boolean;
  admin: boolean;
  statusOf: (name: string) => StatusInfo | undefined;
  mergeTargetId?: string | null;
  onOpenFolder?: (folder: ServiceItem) => void;
  onDragOutFromFolder?: (folder: ServiceItem, child: ServiceItem, x: number, y: number) => void;
  onReorderFolder?: (folderId: string, fromIdx: number, toIdx: number) => void;
  onRename: () => void;
  onDelete: () => void;
  onAdd: () => void;
  onEditItem: (item: ServiceItem) => void;
  onDeleteItem: (item: ServiceItem) => void;
  onContext: (e: React.MouseEvent, item: ServiceItem) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: props.group.id,
    data: { type: "group" },
    disabled: !props.admin,
  });
  const ids = props.group.services.map((s) => `${props.group.id}::${s.id}`);

  return (
    <section
      ref={setNodeRef}
      id={`group-${props.group.id}`}
      className="block wetab-group"
      style={{ transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.5 : 1 }}
      aria-label={props.group.name}
    >
      {!props.hideHeader && (
        <div className="group-head wetab-ghead">
          {props.admin && (
            <span className="drag-handle" {...attributes} {...listeners} title="拖拽调整分组顺序" aria-label="拖拽调整分组顺序">
              <IconGrip size={14} />
            </span>
          )}
          <span className="title">{props.group.name}</span>
          {props.admin && (
            <span className="grouphead-edit">
              <button type="button" className="iconbtn" title="重命名分组" aria-label={`重命名分组 ${props.group.name}`} onClick={props.onRename}><IconEdit size={12} /></button>
              <button type="button" className="iconbtn" title="删除分组" aria-label={`删除分组 ${props.group.name}`} onClick={props.onDelete}><span style={{ color: "var(--danger)" }}>×</span></button>
            </span>
          )}
        </div>
      )}
      <SortableContext items={ids} strategy={rectSortingStrategy}>
        <div className="grid wetab-grid">
          {props.group.services.map((s, i) => (
            <ServiceTile key={s.id} groupId={props.group.id} item={s} admin={props.admin}
              mergeTarget={props.mergeTargetId === `${props.group.id}::${s.id}`}
              status={s.check ? props.statusOf(s.name) : undefined}
              statusOf={props.statusOf}
              onOpenFolder={props.onOpenFolder}
              onContext={(e, it) => props.onContext(e, it)}
              onEdit={() => props.onEditItem(s)}
              onDelete={() => props.onDeleteItem(s)}
              onDragOutFromFolder={props.onDragOutFromFolder}
              onReorderFolder={props.onReorderFolder}
              cardStyle={{ animationDelay: `${Math.min(i * 30 + 40, 400)}ms` }}
            />
          ))}
          {props.admin && (
            <button type="button" className="addcard" onClick={props.onAdd}>
              <IconPlus size={18} />
              添加卡片
            </button>
          )}
        </div>
      </SortableContext>
    </section>
  );
}

/* ---------- 卡片（可排序） ---------- */
function ServiceTile(props: {
  groupId: string;
  item: ServiceItem;
  admin: boolean;
  sortableDisabled?: boolean;
  mergeTarget?: boolean;
  status?: StatusInfo;
  statusOf?: (name: string) => StatusInfo | undefined;
  onOpenFolder?: (folder: ServiceItem) => void;
  onContext: (e: React.MouseEvent, item: ServiceItem) => void;
  onEdit: () => void;
  onDelete: () => void;
  onDragOutFromFolder?: (folder: ServiceItem, child: ServiceItem, x: number, y: number) => void;
  onReorderFolder?: (folderId: string, fromIdx: number, toIdx: number) => void;
  cardStyle?: React.CSSProperties;
}) {
  const sortableId = `${props.groupId}::${props.item.id}`;
  const canDrag = props.admin && !props.sortableDisabled;
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: sortableId,
    data: { type: "service", isFolder: Array.isArray(props.item.children) },
    disabled: !canDrag,
  });
  return (
    <div
      ref={setNodeRef}
      data-service-tile={props.sortableDisabled ? undefined : sortableId}
      className={props.mergeTarget ? "merge-target" : undefined}
      style={{
        transform: CSS.Translate.toString(transform),
        transition: isDragging ? "none" : transition,
        opacity: isDragging ? 0.28 : 1,
        zIndex: isDragging ? 1 : 0,
        display: "grid",
      }}
      {...(canDrag ? attributes : {})}
      {...(canDrag ? listeners : {})}
    >
      <ServiceCard
        item={props.item}
        status={props.status}
        statusOf={props.statusOf}
        onOpenFolder={props.onOpenFolder}
        onContext={props.onContext}
        onEdit={props.onEdit}
        onDelete={props.onDelete}
        onDragOutFromFolder={props.onDragOutFromFolder}
        onReorderFolder={props.onReorderFolder}
        style={props.cardStyle}
      />
    </div>
  );
}

/* ---------- Toast ---------- */
function Toasts() {
  const { toasts, dismissToast } = useStore();
  if (toasts.length === 0) return null;
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <button
          key={t.id}
          type="button"
          className={`toast${t.err ? " err" : ""}${t.leaving ? " leaving" : ""}`}
          onClick={() => dismissToast(t.id)}
          title="点击关闭提示"
        >
          <span className="toast-ico" aria-hidden="true">
            {t.err ? <IconWarn size={14} /> : <IconCheck size={14} />}
          </span>
          <span className="toast-txt">{t.text}</span>
        </button>
      ))}
    </div>
  );
}
