/* WeTab 风格图标编辑抽屉：左侧 400px 磨砂滑出面板，支持「在线图标 / 纯色图标 / 本地上传」+ 裁剪换底 + MyNav 探活/分组/文件夹折叠设置 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, Input, InputNumber, Popconfirm, Segmented, Select, Switch } from "antd";
import {
  DynIcon,
  IconCheck,
  IconChevron,
  IconChevronDown,
  IconEdit,
  IconPlus,
  IconRefresh,
  IconSearch,
  IconSliders,
  IconTrash,
  IconUpload,
  IconX,
  iconKeys,
} from "./icons";
import { IconBlock } from "./IconBlock";
import { IconCropModal } from "./IconCropModal";
import { IconLibraryModal } from "./IconLibraryModal";
import { uploadDataUrlAsIcon } from "../api/client";
import { ICON_LIB_CATEGORIES, ICON_LIB_EVENT, getIconBySlug, loadIconLibrary, matchIconEntry } from "../lib/iconLibrary";
import type { IconLibraryCategory } from "../lib/iconLibrary";
import {
  WETAB_SOLID_PALETTE,
  contrastTextColor,
  dedupeIconCandidates,
  encodeSolidIcon,
  normalizeHexColor,
  parseSolidIcon,
  resolveSolidDisplayText,
  solidTextSizeRatio,
} from "../lib/iconStyle";
import type { OnlineIconCandidate } from "../lib/iconStyle";
import { api } from "../api/client";
import { newId } from "../lib/defaultConfig";
import {
  extractPublicFaviconHost,
  initServiceCheckFromUrl,
  initTcpCheckFromUrl,
  isUnsetServiceIcon,
  normalizeServiceUrl,
  shouldAutoFetchFavicon,
  validateServiceCheck,
} from "../lib/modalHelpers";
import { useStore } from "../state/store";
import type { Group, ServiceItem } from "../types";

type DrawerTab = "online" | "solid" | "upload";

interface AutoIconStatus {
  state: "idle" | "fetching" | "fetched" | "matched" | "error";
  host?: string;
  label?: string;
}

export function EditServiceModal(props: {
  initial: ServiceItem | null; // null = 新增
  groups: Group[];
  groupId: string;
  lockTypeAndGroup?: boolean; // 文件夹子卡片编辑时锁定类型与分组
  directPersist?: boolean; // 非管理模式下右键直达编辑时，完成直接持久化
  onClose: () => void;
  onSave: (groupId: string, item: ServiceItem) => void | Promise<void>;
  onDelete?: () => void;
}) {
  const { toast } = useStore();
  const isNew = !props.initial;
  const initFolder = Array.isArray(props.initial?.children);
  const initSolid = parseSolidIcon(props.initial?.icon);

  const [isFolder, setIsFolder] = useState(initFolder);
  const [gid, setGid] = useState(props.groupId);
  const [item, setItem] = useState<ServiceItem>(
    props.initial
      ? { ...props.initial, children: props.initial.children ? props.initial.children.map((c) => ({ ...c })) : undefined }
      : { id: newId("s"), name: "", url: "", desc: "", icon: "globe" },
  );
  const [withCheck, setWithCheck] = useState(!!props.initial?.check && !initFolder);
  const [err, setErr] = useState("");
  const [saving, setSaving] = useState(false);

  // WeTab 三段式 Tab（在线图标 / 纯色图标 / 本地上传）
  const [activeTab, setActiveTab] = useState<DrawerTab>(() => (initSolid ? "solid" : "online"));

  // 纯色图标状态
  const [solidBg, setSolidBg] = useState<string>(() => initSolid?.bg || "#3864ff");
  const [solidText, setSolidText] = useState<string>(() => initSolid?.text || "");
  const [showGlyphRow, setShowGlyphRow] = useState(false);

  // 在线图标多候选 & D1 图标库展开检索状态
  const [fetchedCandidates, setFetchedCandidates] = useState<{ label: string; dataUrl: string }[]>([]);
  const [fetchedHost, setFetchedHost] = useState<string | null>(null);
  const [fetchingOnline, setFetchingOnline] = useState(false);
  const [autoIconStatus, setAutoIconStatus] = useState<AutoIconStatus>({ state: "idle" });
  const [showLibPicker, setShowLibPicker] = useState(false);
  const [brandQuery, setBrandQuery] = useState("");
  const [brandCat, setBrandCat] = useState<"全部" | IconLibraryCategory>("全部");
  const [libEntries, setLibEntries] = useState(() => loadIconLibrary());

  // 折叠区：更多设置（分组、描述、类型、TCP 探活）
  const [showAdvanced, setShowAdvanced] = useState<boolean>(() => Boolean(initFolder || props.initial?.check));

  // 上传与裁剪器弹窗
  const [cropSrc, setCropSrc] = useState<string | null>(null);
  const [uploadDragOver, setUploadDragOver] = useState(false);
  const [showLibModal, setShowLibModal] = useState(false);

  const fileRef = useRef<HTMLInputElement>(null);
  const colorInputRef = useRef<HTMLInputElement>(null);

  // 用户手动选图标记（新增卡片自动选图不会覆盖用户主动选择的图标）
  const [userPickedIcon, setUserPickedIcon] = useState<boolean>(() => !isNew);
  const userPickedIconRef = useRef(userPickedIcon);
  userPickedIconRef.current = userPickedIcon;

  const autoFetchAbortRef = useRef<AbortController | null>(null);
  const autoFetchedHostRef = useRef<string | null>(null);
  const autoFetchedPromiseRef = useRef<{ host: string; promise: Promise<string | null> } | null>(null);

  const markUserPickedIcon = useCallback((picked: boolean) => {
    userPickedIconRef.current = picked;
    setUserPickedIcon(picked);
    if (picked) {
      autoFetchAbortRef.current?.abort();
      autoFetchAbortRef.current = null;
      autoFetchedPromiseRef.current = null;
      setAutoIconStatus({ state: "idle" });
    }
  }, []);

  /** 拉取目标网址的在线候选图标（新增未选图时自动选中首个抓取结果；编辑态仅刷新候选网格不擅自覆盖） */
  const fetchOnlineCandidates = useCallback(
    async (rawUrl: string, opts?: { applyToNewCard?: boolean; force?: boolean }): Promise<string | null> => {
      if (isFolder) return null;
      const normalized = normalizeServiceUrl(rawUrl);
      const libMatch = normalized ? matchIconEntry(normalized, undefined) : undefined;
      const host = extractPublicFaviconHost(rawUrl);

      if (libMatch && !opts?.force) {
        if (isNew && !userPickedIconRef.current) {
          autoFetchAbortRef.current?.abort();
          autoFetchAbortRef.current = null;
          autoFetchedPromiseRef.current = null;
          if (autoFetchedHostRef.current !== null) {
            autoFetchedHostRef.current = null;
            setItem((prev) => (userPickedIconRef.current ? prev : { ...prev, icon: "globe" }));
          }
          setAutoIconStatus({ state: "matched", label: libMatch.name });
        }
      }

      const shouldApplyAuto = Boolean(
        opts?.applyToNewCard &&
          shouldAutoFetchFavicon({
            isNew,
            isFolder,
            userPickedIcon: userPickedIconRef.current,
            url: rawUrl,
            hasLibraryMatch: Boolean(libMatch),
          }).shouldFetch,
      );

      // 非强制情况下：若为内网/非法地址，重置抓取态并回退过期的自动抓取图
      if (!host || !normalized) {
        autoFetchAbortRef.current?.abort();
        autoFetchAbortRef.current = null;
        autoFetchedPromiseRef.current = null;
        setFetchedCandidates([]);
        setFetchedHost(null);
        setFetchingOnline(false);
        if (isNew && autoFetchedHostRef.current !== null && !userPickedIconRef.current) {
          autoFetchedHostRef.current = null;
          setItem((prev) => (userPickedIconRef.current ? prev : { ...prev, icon: "globe" }));
        }
        setAutoIconStatus({ state: "idle" });
        return null;
      }

      // 新增模式命中本地图标库且非强制刷新时，无需发出远程抓取请求
      if (libMatch && !opts?.force && isNew) {
        setFetchedCandidates([]);
        setFetchedHost(host);
        return null;
      }

      if (!opts?.force && fetchedHost === host && autoFetchedHostRef.current === host) {
        return fetchedCandidates[0]?.dataUrl || null;
      }
      if (!opts?.force && autoFetchedPromiseRef.current?.host === host) {
        return autoFetchedPromiseRef.current.promise;
      }

      autoFetchAbortRef.current?.abort();
      const ac = new AbortController();
      autoFetchAbortRef.current = ac;
      setFetchingOnline(true);
      if (shouldApplyAuto) {
        setAutoIconStatus({ state: "fetching", host });
      }

      const runFetch = async (): Promise<string | null> => {
        try {
          const r = await api.fetchFavicon(normalized, { signal: ac.signal, all: true });
          if (ac.signal.aborted) return null;
          const list =
            r.candidates && r.candidates.length > 0
              ? r.candidates.map((c) => ({ label: c.label, dataUrl: c.dataUrl }))
              : [{ label: r.host || host, dataUrl: r.dataUrl }];
          setFetchedHost(host);
          setFetchedCandidates(list);
          autoFetchedHostRef.current = host;

          if (shouldApplyAuto && !userPickedIconRef.current) {
            setItem((prev) => (userPickedIconRef.current ? prev : { ...prev, icon: list[0].dataUrl }));
            setAutoIconStatus({ state: "fetched", host: r.host || host });
          } else if (opts?.force && list[0]) {
            setAutoIconStatus({ state: "fetched", host: r.host || host });
          }
          return list[0]?.dataUrl || null;
        } catch {
          if (!ac.signal.aborted) {
            setFetchedHost(host);
            setFetchedCandidates([]);
            autoFetchedHostRef.current = host;
            if (shouldApplyAuto || opts?.force) {
              setAutoIconStatus({ state: "error", host });
            }
          }
          return null;
        } finally {
          if (autoFetchAbortRef.current === ac) {
            autoFetchAbortRef.current = null;
            setFetchingOnline(false);
            if (autoFetchedPromiseRef.current?.host === host) {
              autoFetchedPromiseRef.current = null;
            }
          }
        }
      };

      const promise = runFetch();
      autoFetchedPromiseRef.current = { host, promise };
      return promise;
    },
    [fetchedCandidates, fetchedHost, isFolder, isNew],
  );

  useEffect(() => {
    const sync = () => setLibEntries(loadIconLibrary());
    window.addEventListener(ICON_LIB_EVENT, sync);
    return () => window.removeEventListener(ICON_LIB_EVENT, sync);
  }, []);

  useEffect(() => {
    return () => {
      autoFetchAbortRef.current?.abort();
    };
  }, []);

  // 监听 URL 变化：新增模式防抖自动抓取并应用；编辑模式在「在线图标」页签下自动补充该域名的在线候选
  useEffect(() => {
    if (isFolder) return;
    const raw = item.url.trim();
    if (!raw) {
      void fetchOnlineCandidates("", { applyToNewCard: isNew && !userPickedIcon });
      return;
    }
    const normalized = normalizeServiceUrl(raw);
    if (isNew && !userPickedIcon && normalized && matchIconEntry(normalized, undefined)) {
      void fetchOnlineCandidates(raw, { applyToNewCard: true });
      return;
    }
    // 编辑已有卡片时，仅在公网 URL 且位于在线图标页签下后台拉取多候选（绝不覆盖当前图标）
    if (!isNew && activeTab !== "online") return;
    // 用户已在新增时主动选了图标且切到纯色/上传时，不干扰
    if (isNew && userPickedIcon && activeTab !== "online") return;

    const timer = window.setTimeout(() => {
      void fetchOnlineCandidates(raw, { applyToNewCard: isNew && !userPickedIcon });
    }, 550);
    return () => window.clearTimeout(timer);
  }, [activeTab, fetchOnlineCandidates, isFolder, isNew, item.url, libEntries, userPickedIcon]);

  const onCloseRef = useRef(props.onClose);
  onCloseRef.current = props.onClose;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && !cropSrc && !showLibModal) {
        onCloseRef.current();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [cropSrc, showLibModal]);

  // 组合「在线图标」候选网格（当前图标 + 本地 D1 图标库命中项 + 远程抓取候选）
  const onlineCandidates = useMemo<OnlineIconCandidate[]>(() => {
    if (isFolder) return [];
    const list: OnlineIconCandidate[] = [];

    // 1. 当前已选图片 / 品牌图标（放首位方便直观对照与点笔裁剪）
    const cur = item.icon || "";
    if (/^(data:|https?:\/\/|\/)/.test(cur)) {
      list.push({ id: "current-img", iconValue: cur, previewSrc: cur, label: "当前图标", source: "current" });
    } else if (cur.startsWith("brand:")) {
      const slug = cur.slice(6);
      const entry = getIconBySlug(slug);
      if (entry) {
        list.push({
          id: `current-brand-${entry.slug}`,
          iconValue: cur,
          previewSrc: entry.icon_content.startsWith("glyph:") ? undefined : entry.icon_content,
          label: entry.name,
          source: "current",
        });
      }
    }

    // 2. 按 URL / 域名匹配的 D1 图标库条目
    const normalized = normalizeServiceUrl(item.url || item.lanUrl || "");
    const host = extractPublicFaviconHost(item.url);
    if (normalized) {
      const exact = matchIconEntry(normalized, item.name);
      if (exact) {
        list.push({
          id: `lib-${exact.id}`,
          iconValue: `brand:${exact.slug}`,
          previewSrc: exact.icon_content.startsWith("glyph:") ? undefined : exact.icon_content,
          label: exact.name,
          source: "library",
        });
      }
    }
    if (host) {
      const rootDomain = host.replace(/^www\./, "").split(".")[0] || "";
      for (const entry of libEntries) {
        if (!entry.site_url && !entry.slug) continue;
        const hitHost = entry.site_url.toLowerCase().includes(host.replace(/^www\./, ""));
        const hitRoot = rootDomain.length >= 3 && entry.slug.toLowerCase() === rootDomain;
        if (hitHost || hitRoot) {
          list.push({
            id: `lib-rel-${entry.id}`,
            iconValue: `brand:${entry.slug}`,
            previewSrc: entry.icon_content.startsWith("glyph:") ? undefined : entry.icon_content,
            label: entry.name,
            source: "library",
          });
        }
      }
    }

    // 3. 远程多源自动抓取候选
    fetchedCandidates.forEach((fc, idx) => {
      list.push({
        id: `fetched-${idx}`,
        iconValue: fc.dataUrl,
        previewSrc: fc.dataUrl,
        label: fc.label,
        source: "fetched",
      });
    });

    return dedupeIconCandidates(list);
  }, [fetchedCandidates, isFolder, item.icon, item.lanUrl, item.name, item.url, libEntries]);

  const handleToggleCheck = (checked: boolean) => {
    setWithCheck(checked);
    if (err) setErr("");
    if (checked) {
      setItem((prev) => ({
        ...prev,
        check: initServiceCheckFromUrl(prev.lanUrl || prev.url, prev.check),
      }));
    }
  };

  const handleUrlChange = (nextUrl: string) => {
    if (err) setErr("");
    setItem((prev) => {
      let nextCheck = prev.check;
      if (withCheck) {
        if (prev.check?.type === "http" && !prev.check.url?.trim()) {
          nextCheck = initServiceCheckFromUrl(prev.lanUrl || nextUrl, prev.check, "http");
        } else if (!prev.check || !prev.check.host.trim()) {
          const parsed = initTcpCheckFromUrl(prev.lanUrl || nextUrl);
          if (parsed.host) nextCheck = parsed;
        }
      }
      return { ...prev, url: nextUrl, check: nextCheck };
    });
  };

  const handleLanUrlChange = (nextLanUrl: string) => {
    if (err) setErr("");
    setItem((prev) => {
      let nextCheck = prev.check;
      if (withCheck) {
        if (prev.check?.type === "http" && !prev.check.url?.trim()) {
          nextCheck = initServiceCheckFromUrl(nextLanUrl || prev.url, prev.check, "http");
        } else if (!prev.check || !prev.check.host.trim()) {
          const parsed = initTcpCheckFromUrl(nextLanUrl || prev.url);
          if (parsed.host) nextCheck = parsed;
        }
      }
      return { ...prev, lanUrl: nextLanUrl, check: nextCheck };
    });
  };

  const applySolidIcon = (nextBg: string, nextText: string) => {
    const cleanBg = normalizeHexColor(nextBg);
    setSolidBg(cleanBg);
    setSolidText(nextText);
    markUserPickedIcon(true);
    setItem((prev) => ({ ...prev, icon: encodeSolidIcon(cleanBg, nextText) }));
  };

  const handleTabSwitch = (nextTab: DrawerTab) => {
    setActiveTab(nextTab);
    if (nextTab === "solid") {
      // 切到纯色图标时，若当前尚不是 solid: 图标，立即同步预览到当前选中纯色
      if (!parseSolidIcon(item.icon)) {
        applySolidIcon(solidBg, solidText);
      }
    }
  };

  const setIconFromFile = (file: File) => {
    if (!file.type.startsWith("image/") && !/\.(png|jpe?g|webp|svg|ico|gif)$/i.test(file.name)) {
      toast("请选择图片格式文件（PNG / JPG / SVG / WebP）", true);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setCropSrc(String(reader.result));
    reader.readAsDataURL(file);
  };

  const save = async () => {
    if (saving) return;
    if (!item.name.trim()) {
      setErr("请填写卡片名称");
      return;
    }
    if (!isFolder) {
      const rawWan = item.url.trim();
      const rawLan = (item.lanUrl || "").trim();
      if (!rawWan && !rawLan) {
        setErr("请至少填写外网地址或内网地址");
        return;
      }
      const url = rawWan ? normalizeServiceUrl(rawWan) : "";
      if (rawWan && !url) {
        setErr("外网地址必须为有效的 http:// 或 https:// 地址");
        return;
      }
      const lanUrl = rawLan ? normalizeServiceUrl(rawLan) : "";
      if (rawLan && !lanUrl) {
        setErr("内网地址必须为有效的 http:// 或 https:// 地址");
        return;
      }
      const isHttpCheck = item.check?.type === "http";
      const normalizedCheckUrl = isHttpCheck ? normalizeServiceUrl(item.check?.url || "") || (item.check?.url || "").trim() : "";
      const expectNum = Number(item.check?.expectStatus || 0);
      const normalizedCheck = withCheck
        ? isHttpCheck
          ? {
              ...initServiceCheckFromUrl(normalizedCheckUrl || lanUrl || url || "", item.check, "http"),
              url: normalizedCheckUrl,
              expectStatus: expectNum > 0 ? expectNum : undefined,
            }
          : {
              type: "tcp" as const,
              host: (item.check?.host || "").trim(),
              port: Number(item.check?.port || 0),
            }
        : undefined;
      if (withCheck) {
        const checkErr = validateServiceCheck(normalizedCheck);
        if (checkErr) {
          setShowAdvanced(true);
          setErr(checkErr);
          return;
        }
      }

      let finalIcon = item.icon;
      const decision = shouldAutoFetchFavicon({
        isNew,
        isFolder: false,
        userPickedIcon: userPickedIconRef.current,
        url: url || "",
        hasLibraryMatch: Boolean(matchIconEntry(url || lanUrl || "", undefined)),
      });

      setSaving(true);
      try {
        if (decision.shouldFetch && url && isUnsetServiceIcon(finalIcon)) {
          const fetched = await Promise.race<string | null>([
            fetchOnlineCandidates(url, { applyToNewCard: true }),
            new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 3500)),
          ]);
          if (fetched) finalIcon = fetched;
        }
        const next: ServiceItem = {
          ...item,
          name: item.name.trim(),
          url: url || "",
          lanUrl: lanUrl || undefined,
          icon: finalIcon,
          check: normalizedCheck,
        };
        await props.onSave(gid, next);
        toast(props.directPersist ? "卡片已保存" : props.initial ? "已更新（点击顶部「保存」生效）" : "已添加（点击顶部「保存」生效）");
        props.onClose();
      } catch (e) {
        setErr((e as Error).message || "保存失败");
      } finally {
        setSaving(false);
      }
      return;
    }

    // 文件夹保存
    const cleanKids: ServiceItem[] = [];
    for (const c of item.children || []) {
      const cName = c.name.trim();
      const cWan = c.url.trim();
      const cLan = (c.lanUrl || "").trim();
      if (!cName && !cWan && !cLan) continue;
      if (!cName || (!cWan && !cLan)) {
        setErr("文件夹子卡片名称及至少一个地址（外网或内网）不能为空");
        return;
      }
      const url = cWan ? normalizeServiceUrl(cWan) : "";
      if (cWan && !url) {
        setErr(`子卡片「${cName}」的外网地址必须为 http:// 或 https:// 协议`);
        return;
      }
      const lanUrl = cLan ? normalizeServiceUrl(cLan) : "";
      if (cLan && !lanUrl) {
        setErr(`子卡片「${cName}」的内网地址必须为 http:// 或 https:// 协议`);
        return;
      }
      cleanKids.push({ ...c, name: cName, url: url || "", lanUrl: lanUrl || undefined });
    }
    setSaving(true);
    try {
      const next: ServiceItem = { ...item, name: item.name.trim(), url: "", lanUrl: undefined, check: undefined, children: cleanKids };
      await props.onSave(gid, next);
      toast(props.directPersist ? "文件夹已保存" : props.initial ? "已更新（点击顶部「保存」生效）" : "已添加（点击顶部「保存」生效）");
      props.onClose();
    } catch (e) {
      setErr((e as Error).message || "保存失败");
    } finally {
      setSaving(false);
    }
  };

  const canManualFetchFavicon = !isFolder && Boolean(extractPublicFaviconHost(item.url));
  const activeCheck = withCheck ? item.check || initServiceCheckFromUrl(item.lanUrl || item.url) : undefined;
  const checkMode: "tcp" | "http" = activeCheck?.type === "http" ? "http" : "tcp";
  const previewKids = (item.children || []).slice(0, 4);
  const currentGroupName = props.groups.find((g) => g.id === gid)?.name || "默认";

  // 纯色图标实时预览派生值
  const solidPreviewText = resolveSolidDisplayText(solidText, item.name);
  const solidPreviewFg = contrastTextColor(solidBg);
  const solidPreviewFontPx = Math.round(68 * solidTextSizeRatio(solidPreviewText));
  const isCustomSolidColor = !WETAB_SOLID_PALETTE.includes(normalizeHexColor(solidBg) as (typeof WETAB_SOLID_PALETTE)[number]);
  const hasUploadedImage = /^(data:|https?:\/\/|\/)/.test(item.icon || "");

  const filteredLibEntries = useMemo(() => {
    const q = brandQuery.trim().toLowerCase();
    return libEntries.filter((b) => {
      if (brandCat !== "全部" && b.category !== brandCat) return false;
      if (!q) return true;
      return b.name.toLowerCase().includes(q) || b.slug.toLowerCase().includes(q) || b.source.toLowerCase().includes(q);
    });
  }, [brandCat, brandQuery, libEntries]);

  return (
    <div
      className="wetab-drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={props.initial ? (isFolder ? "编辑文件夹" : "编辑卡片") : "添加卡片"}
      onClick={(e) => {
        if (e.target === e.currentTarget) props.onClose();
      }}
    >
      <form
        className="wetab-icon-drawer"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {/* 顶栏：< 编辑图标 / 自定义添加   [删除] [完成] */}
        <header className="wetab-drawer-head">
          <button
            type="button"
            className="wetab-drawer-back"
            onClick={props.onClose}
            aria-label="关闭图标编辑面板"
          >
            <IconChevron size={17} className="wetab-back-ico" />
            <span>{props.initial ? (isFolder ? "编辑文件夹" : "编辑卡片") : "添加卡片"}</span>
          </button>

          <div className="wetab-drawer-actions">
            {props.initial && props.onDelete && (
              <Popconfirm
                title={
                  isFolder && (item.children?.length || 0) > 0
                    ? `确定删除文件夹「${item.name}」及其中 ${item.children?.length} 张子卡片？`
                    : `确定删除「${item.name || "该卡片"}」？`
                }
                okText="删除"
                cancelText="取消"
                okButtonProps={{ danger: true }}
                onConfirm={() => {
                  props.onDelete!();
                  toast(props.directPersist ? "已删除卡片" : "已删除（点击顶部「保存」生效）");
                  props.onClose();
                }}
              >
                <button
                  type="button"
                  className="wetab-drawer-del"
                  title="删除此卡片"
                  aria-label="删除此卡片"
                >
                  <IconTrash size={14} />
                </button>
              </Popconfirm>
            )}
            <Button type="primary" htmlType="submit" autoInsertSpace={false} loading={saving} className="wetab-done-btn">
              完成
            </Button>
          </div>
        </header>

        {/* 主体滚动区 */}
        <div className="wetab-drawer-body">
          {err && (
            <div className="formerr" role="alert" style={{ marginBottom: 12 }}>
              {err}
            </div>
          )}

          {/* WeTab 核心输入区：外网地址 + 内网地址（可选） + 名称 */}
          {!isFolder && (
            <>
              <div className="wetab-field-box wetab-url-box">
                <span className="wetab-net-tag is-wan" aria-hidden="true">
                  外网
                </span>
                <textarea
                  id="es-url"
                  className="wetab-textarea"
                  rows={2}
                  value={item.url}
                  onChange={(e) => handleUrlChange(e.target.value)}
                  onBlur={() => {
                    if (item.url.trim()) {
                      void fetchOnlineCandidates(item.url, { applyToNewCard: isNew && !userPickedIcon });
                    }
                  }}
                  placeholder="外网地址（如 https://nas.example.com）"
                  aria-label="外网地址"
                />
                {item.url && (
                  <button
                    type="button"
                    className="wetab-clear-btn"
                    aria-label="清空外网地址"
                    onClick={() => handleUrlChange("")}
                  >
                    <IconX size={11} />
                  </button>
                )}
              </div>

              <div className="wetab-field-box wetab-lan-box">
                <span className="wetab-net-tag is-lan" aria-hidden="true">
                  内网
                </span>
                <input
                  id="es-lan-url"
                  type="text"
                  className="wetab-input"
                  value={item.lanUrl || ""}
                  onChange={(e) => handleLanUrlChange(e.target.value)}
                  placeholder="内网地址（可选，如 http://192.168.1.2:5666）"
                  aria-label="内网地址（可选）"
                />
                {item.lanUrl && (
                  <button
                    type="button"
                    className="wetab-clear-btn"
                    aria-label="清空内网地址"
                    onClick={() => handleLanUrlChange("")}
                  >
                    <IconX size={11} />
                  </button>
                )}
              </div>
            </>
          )}

          <div className="wetab-field-box wetab-name-box">
            <span className="wetab-field-ico" aria-hidden="true">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="4" width="18" height="16" rx="2.5" />
                <path d="M7 9h10M7 13h6" />
              </svg>
            </span>
            <input
              id="es-name"
              type="text"
              className="wetab-input"
              autoFocus={isNew}
              value={item.name}
              onChange={(e) => {
                if (err) setErr("");
                setItem({ ...item, name: e.target.value });
              }}
              placeholder={isFolder ? "文件夹名称" : "名称"}
              aria-label="卡片名称"
            />
            {item.name && (
              <button
                type="button"
                className="wetab-clear-btn"
                aria-label="清空名称"
                onClick={() => setItem({ ...item, name: "" })}
              >
                <IconX size={11} />
              </button>
            )}
          </div>

          {/* 文件夹视图 vs 普通图标 WeTab 三段式模式 */}
          {isFolder ? (
            <div className="wetab-folder-panel">
              <div className="wetab-folder-preview-row">
                <span className="edit-preview-folder">
                  {previewKids.map((k) => (
                    <IconBlock className="mini-ico" key={k.id} url={k.url || k.lanUrl || ""} name={k.name || "?"} icon={k.icon} size={13} />
                  ))}
                  {previewKids.length === 0 && (
                    <IconBlock className="mini-ico" url="" name={item.name || "F"} icon={item.icon || "folder"} size={14} />
                  )}
                </span>
                <div className="edit-preview-meta">
                  <div className="wetab-folder-title">{item.name.trim() || "未命名文件夹"}</div>
                  <div className="wetab-folder-sub">文件夹 · {(item.children || []).length} 张子卡片</div>
                </div>
              </div>

              <div className="field" style={{ marginTop: 12 }}>
                <label>文件夹内子卡片（{(item.children || []).length}）</label>
                {(item.children || []).map((c, idx) => (
                  <div key={c.id} className="folder-child-card">
                    <div className="folder-child-row">
                      <Input
                        value={c.name}
                        onChange={(e) => {
                          const kids = [...(item.children || [])];
                          kids[idx] = { ...c, name: e.target.value };
                          setItem({ ...item, children: kids });
                        }}
                        placeholder="名称"
                        style={{ flex: "0 1 112px", minWidth: 88 }}
                      />
                      <Input
                        value={c.url}
                        onChange={(e) => {
                          const kids = [...(item.children || [])];
                          kids[idx] = { ...c, url: e.target.value };
                          setItem({ ...item, children: kids });
                        }}
                        placeholder="外网 https://..."
                        style={{ flex: 1, minWidth: 120 }}
                      />
                      <Button
                        danger
                        size="small"
                        icon={<IconTrash size={12} />}
                        aria-label={`移除子卡片 ${c.name || idx + 1}`}
                        onClick={() => setItem({ ...item, children: (item.children || []).filter((_, i) => i !== idx) })}
                      />
                    </div>
                    <Input
                      size="small"
                      value={c.lanUrl || ""}
                      onChange={(e) => {
                        const kids = [...(item.children || [])];
                        kids[idx] = { ...c, lanUrl: e.target.value };
                        setItem({ ...item, children: kids });
                      }}
                      placeholder="内网地址（可选，如 http://192.168.1.2:8096）"
                    />
                  </div>
                ))}
                <Button
                  size="small"
                  icon={<IconPlus size={13} />}
                  onClick={() => {
                    setItem({
                      ...item,
                      children: [...(item.children || []), { id: newId("s"), name: "", url: "", icon: "globe" }],
                    });
                  }}
                >
                  添加子卡片
                </Button>
              </div>
            </div>
          ) : (
            <>
              {/* WeTab 三段式图标模式切换：在线图标 / 纯色图标 / 本地上传 */}
              <div className="wetab-tabs" role="tablist" aria-label="图标来源模式">
                {(
                  [
                    { key: "online", label: "在线图标" },
                    { key: "solid", label: "纯色图标" },
                    { key: "upload", label: "本地上传" },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.key}
                    type="button"
                    role="tab"
                    aria-selected={activeTab === t.key}
                    className={`wetab-tab-btn${activeTab === t.key ? " active" : ""}`}
                    onClick={() => handleTabSwitch(t.key)}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              {/* ====== Tab 1: 在线图标 ====== */}
              {activeTab === "online" && (
                <div className="wetab-tab-panel" role="tabpanel" aria-label="在线图标">
                  {/* 状态条 + 手动刷新 */}
                  <div className="wetab-online-bar">
                    <span className="wetab-online-hint" role="status" aria-live="polite">
                      {fetchingOnline ? (
                        <>
                          <span className="edit-preview-dot" aria-hidden="true" />
                          正在抓取在线图标…
                        </>
                      ) : autoIconStatus.state === "fetched" && autoIconStatus.host ? (
                        <span className="is-ok">✓ 已获取 {autoIconStatus.host} 图标，悬停可裁剪换底</span>
                      ) : autoIconStatus.state === "matched" && autoIconStatus.label ? (
                        <span className="is-ok">✓ 已匹配图标库「{autoIconStatus.label}」</span>
                      ) : autoIconStatus.state === "error" ? (
                        <span>未抓取到公网图标，可切换「纯色图标」或「本地上传」</span>
                      ) : onlineCandidates.length > 0 ? (
                        <span>点击选择图标，悬停点击画笔可裁剪或加底色</span>
                      ) : (
                        <span>输入公网链接自动获取在线图标</span>
                      )}
                    </span>
                    {canManualFetchFavicon && (
                      <button
                        type="button"
                        className="wetab-mini-action"
                        disabled={fetchingOnline}
                        onClick={() => void fetchOnlineCandidates(item.url, { applyToNewCard: false, force: true })}
                        title="重新从公网抓取图标"
                      >
                        <IconRefresh size={12} />
                        <span>刷新</span>
                      </button>
                    )}
                  </div>

                  {/* 4 列圆角方块候选网格 */}
                  <div className="wetab-online-grid">
                    {onlineCandidates.map((cand) => {
                      const selected = item.icon === cand.iconValue;
                      const editableSrc = cand.previewSrc;
                      return (
                        <div
                          key={cand.id}
                          className={`wetab-cand-tile${selected ? " selected" : ""}`}
                        >
                          <button
                            type="button"
                            className="wetab-cand-pick"
                            aria-pressed={selected}
                            aria-label={`选择图标 ${cand.label}`}
                            title={cand.label}
                            onClick={() => {
                              markUserPickedIcon(true);
                              setItem((prev) => ({ ...prev, icon: cand.iconValue }));
                            }}
                          >
                            {editableSrc ? (
                              <img src={editableSrc} alt="" className="wetab-cand-img" />
                            ) : (
                              <IconBlock
                                url={item.url || item.lanUrl || ""}
                                name={item.name || cand.label}
                                icon={cand.iconValue}
                                size={26}
                                className="wetab-cand-fallback"
                              />
                            )}
                          </button>

                          {editableSrc && (
                            <button
                              type="button"
                              className="wetab-cand-pen"
                              title="裁剪 / 换背景底色"
                              aria-label={`裁剪图标 ${cand.label}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                setCropSrc(editableSrc);
                              }}
                            >
                              <IconEdit size={15} />
                            </button>
                          )}

                          {selected && (
                            <span className="wetab-cand-check" aria-hidden="true">
                              <IconCheck size={10} strokeWidth={2.6} />
                            </span>
                          )}
                        </div>
                      );
                    })}

                    {/* 抓取中骨架占位 */}
                    {fetchingOnline && (
                      <>
                        <div className="wetab-cand-skel" aria-hidden="true" />
                        <div className="wetab-cand-skel" aria-hidden="true" />
                      </>
                    )}

                    {/* 无候选时的默认首字母预览方块 */}
                    {!fetchingOnline && onlineCandidates.length === 0 && (
                      <div className="wetab-cand-tile selected">
                        <div className="wetab-cand-pick" aria-label="默认首字母图标">
                          <IconBlock
                            url={item.url || item.lanUrl || ""}
                            name={item.name || "N"}
                            icon={item.icon}
                            size={24}
                            className="wetab-cand-fallback"
                          />
                        </div>
                        <span className="wetab-cand-check" aria-hidden="true">
                          <IconCheck size={10} strokeWidth={2.6} />
                        </span>
                      </div>
                    )}
                  </div>

                  {/* 内置 D1 图标库展开区 */}
                  <div className="wetab-sub-section">
                    <div className="wetab-sub-head">
                      <button
                        type="button"
                        className="wetab-disclosure-btn"
                        aria-expanded={showLibPicker}
                        onClick={() => setShowLibPicker((v) => !v)}
                      >
                        <IconChevronDown size={13} className={`wetab-chev${showLibPicker ? " open" : ""}`} />
                        <span>从内置图标库挑选（{libEntries.length}）</span>
                      </button>
                      <button
                        type="button"
                        className="wetab-mini-action"
                        onClick={() => setShowLibModal(true)}
                      >
                        <IconSliders size={12} />
                        <span>管理库</span>
                      </button>
                    </div>

                    {showLibPicker && (
                      <div className="wetab-lib-box">
                        <Input
                          allowClear
                          size="small"
                          prefix={<IconSearch size={12} />}
                          value={brandQuery}
                          onChange={(e) => setBrandQuery(e.target.value)}
                          placeholder="搜索网站（如 GitHub、Docker、哔哩哔哩）"
                          style={{ marginBottom: 8 }}
                        />
                        <div style={{ marginBottom: 8, overflowX: "auto" }}>
                          <Segmented
                            size="small"
                            value={brandCat}
                            onChange={(v) => setBrandCat(v as "全部" | IconLibraryCategory)}
                            options={ICON_LIB_CATEGORIES}
                          />
                        </div>
                        <div className="iconlib-grid iconlib-picker-grid">
                          {filteredLibEntries.map((b) => {
                            const targetIcon = `brand:${b.slug}`;
                            const selected = item.icon === targetIcon;
                            return (
                              <button
                                key={b.id}
                                type="button"
                                className={`iconlib-pick-btn${selected ? " selected" : ""}`}
                                aria-pressed={selected}
                                onClick={() => {
                                  if (err) setErr("");
                                  markUserPickedIcon(true);
                                  setItem((prev) => ({
                                    ...prev,
                                    icon: targetIcon,
                                    name: prev.name.trim() ? prev.name : b.name,
                                    url: !prev.url.trim() && b.site_url ? b.site_url : prev.url,
                                  }));
                                }}
                                title={`${b.name}${b.source ? ` · ${b.source}` : ""}`}
                              >
                                <IconBlock url={b.site_url} name={b.name} icon={targetIcon} size={20} className="ico-block" />
                                <span className="iconlib-pick-name">{b.name}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* ====== Tab 2: 纯色图标（精确复刻 WeTab） ====== */}
              {activeTab === "solid" && (
                <div className="wetab-tab-panel wetab-solid-panel" role="tabpanel" aria-label="纯色图标">
                  {/* 居中 68×68 圆角大预览 */}
                  <div className="wetab-solid-stage">
                    <div
                      className="wetab-solid-preview"
                      style={{ background: solidBg, color: solidPreviewFg }}
                      aria-label={`纯色图标预览 ${solidPreviewText || "无文字"}`}
                    >
                      {solidPreviewText ? (
                        <span style={{ fontSize: `${solidPreviewFontPx}px`, color: solidPreviewFg }}>
                          {solidPreviewText}
                        </span>
                      ) : null}
                    </div>
                  </div>

                  {/* WeTab 2 行 × 10 列圆形色板（19 精选色 + 1 彩虹取色器） */}
                  <div className="wetab-swatch-grid" role="radiogroup" aria-label="纯色图标背景色">
                    {WETAB_SOLID_PALETTE.map((hex) => {
                      const active = normalizeHexColor(solidBg) === hex;
                      return (
                        <button
                          key={hex}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          aria-label={`选择颜色 ${hex}`}
                          title={hex}
                          className={`wetab-swatch${active ? " active" : ""}`}
                          style={{ background: hex }}
                          onClick={() => applySolidIcon(hex, solidText)}
                        />
                      );
                    })}
                    <button
                      type="button"
                      className={`wetab-swatch is-rainbow${isCustomSolidColor ? " active" : ""}`}
                      title="自定义颜色"
                      aria-label="自定义颜色"
                      onClick={() => colorInputRef.current?.click()}
                    >
                      <input
                        ref={colorInputRef}
                        type="color"
                        className="wetab-color-native"
                        aria-label="选择自定义图标颜色"
                        value={normalizeHexColor(solidBg)}
                        onChange={(e) => applySolidIcon(e.target.value, solidText)}
                      />
                    </button>
                  </div>

                  {/* WeTab [T] 图标文字输入框 */}
                  <div className="wetab-field-box wetab-solid-input-box">
                    <span className="wetab-t-badge" aria-hidden="true">T</span>
                    <input
                      type="text"
                      className="wetab-input"
                      maxLength={4}
                      value={solidText}
                      onChange={(e) => applySolidIcon(solidBg, e.target.value)}
                      placeholder="图标文字，建议1-2个字符"
                      aria-label="图标文字"
                    />
                    {solidText && (
                      <button
                        type="button"
                        className="wetab-clear-btn"
                        aria-label="清空图标文字"
                        onClick={() => applySolidIcon(solidBg, "")}
                      >
                        <IconX size={11} />
                      </button>
                    )}
                  </div>

                  {/* 轻量折叠：内置基础线性图形 */}
                  <div className="wetab-sub-section">
                    <button
                      type="button"
                      className="wetab-disclosure-btn"
                      aria-expanded={showGlyphRow}
                      onClick={() => setShowGlyphRow((v) => !v)}
                    >
                      <IconChevronDown size={13} className={`wetab-chev${showGlyphRow ? " open" : ""}`} />
                      <span>改用内置线性图形</span>
                    </button>
                    {showGlyphRow && (
                      <div className="wetab-glyph-grid">
                        {iconKeys.map((k) => {
                          const selected = item.icon === k;
                          return (
                            <button
                              key={k}
                              type="button"
                              className={`wetab-glyph-btn${selected ? " selected" : ""}`}
                              aria-pressed={selected}
                              title={k}
                              onClick={() => {
                                markUserPickedIcon(true);
                                setItem((prev) => ({ ...prev, icon: k }));
                              }}
                            >
                              <DynIcon name={k} size={15} />
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* ====== Tab 3: 本地上传 ====== */}
              {activeTab === "upload" && (
                <div className="wetab-tab-panel wetab-upload-panel" role="tabpanel" aria-label="本地上传">
                  {hasUploadedImage && (
                    <div className="wetab-upload-current">
                      <img src={item.icon} alt="" className="wetab-upload-thumb" />
                      <div className="wetab-upload-cur-actions">
                        <Button
                          size="small"
                          icon={<IconEdit size={12} />}
                          onClick={() => setCropSrc(item.icon!)}
                        >
                          裁剪 / 换底色
                        </Button>
                        <Button
                          size="small"
                          onClick={() => fileRef.current?.click()}
                        >
                          更换图片
                        </Button>
                      </div>
                    </div>
                  )}

                  <div
                    className={`wetab-dropzone${uploadDragOver ? " is-over" : ""}`}
                    role="button"
                    tabIndex={0}
                    aria-label="点击或拖拽上传本地图标"
                    onClick={() => fileRef.current?.click()}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        fileRef.current?.click();
                      }
                    }}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setUploadDragOver(true);
                    }}
                    onDragLeave={() => setUploadDragOver(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setUploadDragOver(false);
                      const f = e.dataTransfer.files?.[0];
                      if (f) setIconFromFile(f);
                    }}
                  >
                    <span className="wetab-dropzone-ico" aria-hidden="true">
                      <IconUpload size={22} />
                    </span>
                    <div className="wetab-dropzone-title">点击上传或拖入图标图片</div>
                    <div className="wetab-dropzone-sub">支持 PNG / JPG / SVG / WebP，上传后自动进入裁剪与换底</div>
                  </div>

                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/*"
                    style={{ display: "none" }}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) setIconFromFile(f);
                      e.target.value = "";
                    }}
                  />

                  <div className="wetab-upload-url-row">
                    <label htmlFor="es-custom-icon-url">或直接粘贴图片地址 / DataURL</label>
                    <Input
                      id="es-custom-icon-url"
                      allowClear
                      value={hasUploadedImage ? item.icon : ""}
                      onChange={(e) => {
                        const nextVal = e.target.value;
                        markUserPickedIcon(Boolean(nextVal.trim()));
                        setItem((prev) => ({ ...prev, icon: nextVal || "globe" }));
                      }}
                      placeholder="粘贴图片链接（https://...）"
                    />
                  </div>
                </div>
              )}
            </>
          )}

          {/* MyNav 专属折叠配置：分组、描述、类型与 TCP 在线探活 */}
          <div className="wetab-adv-section">
            <button
              type="button"
              className="wetab-adv-toggle"
              aria-expanded={showAdvanced}
              onClick={() => setShowAdvanced((v) => !v)}
            >
              <span className="wetab-adv-left">
                <IconChevronDown size={13} className={`wetab-chev${showAdvanced ? " open" : ""}`} />
                <span>更多设置</span>
              </span>
              <span className="wetab-adv-summary">
                {currentGroupName}
                {withCheck ? ` · ${checkMode === "http" ? "HTTP/SSL 探活" : "TCP 探活"}` : ""}
              </span>
            </button>

            {showAdvanced && (
              <div className="wetab-adv-body">
                {!props.lockTypeAndGroup && (
                  <div className="field">
                    <label>卡片类型</label>
                    <Segmented
                      size="small"
                      value={isFolder ? "folder" : "service"}
                      onChange={(v) => {
                        setIsFolder(v === "folder");
                        if (err) setErr("");
                      }}
                      options={[
                        { label: "服务卡片", value: "service" },
                        { label: "文件夹", value: "folder" },
                      ]}
                    />
                  </div>
                )}

                {!props.lockTypeAndGroup && (
                  <div className="field">
                    <label htmlFor="es-group">所属分组</label>
                    <Select
                      id="es-group"
                      value={gid}
                      onChange={(v) => setGid(v)}
                      style={{ width: "100%" }}
                      options={props.groups.map((g) => ({ label: g.name, value: g.id }))}
                    />
                  </div>
                )}

                {!isFolder && (
                  <>
                    <div className="field">
                      <label htmlFor="es-desc">描述（可选）</label>
                      <Input
                        id="es-desc"
                        value={item.desc || ""}
                        onChange={(e) => setItem({ ...item, desc: e.target.value })}
                        placeholder="悬停提示说明（如：媒体库）"
                      />
                    </div>

                    <div className="field">
                      <div className="wetab-switch-row">
                        <Switch checked={withCheck} onChange={handleToggleCheck} />
                        <span style={{ fontSize: 13 }}>启用在线状态检测</span>
                      </div>
                    </div>

                    {withCheck && activeCheck && (
                      <>
                        <div className="field">
                          <label>探活方式</label>
                          <Segmented
                            size="small"
                            value={checkMode}
                            onChange={(v) => {
                              if (err) setErr("");
                              const nextMode = v === "http" ? "http" : "tcp";
                              setItem({
                                ...item,
                                check: initServiceCheckFromUrl(item.lanUrl || item.url, activeCheck, nextMode),
                              });
                            }}
                            options={[
                              { label: "HTTP / HTTPS（状态码 + 证书）", value: "http" },
                              { label: "TCP 端口", value: "tcp" },
                            ]}
                          />
                        </div>

                        {checkMode === "http" ? (
                          <div className="row" style={{ gap: 8 }}>
                            <div className="field" style={{ flex: 2.2, marginTop: 0 }}>
                              <label htmlFor="es-check-url">检测地址 (URL)</label>
                              <Input
                                id="es-check-url"
                                value={activeCheck.url || ""}
                                onChange={(e) => {
                                  if (err) setErr("");
                                  setItem({ ...item, check: { ...activeCheck, type: "http", url: e.target.value } });
                                }}
                                placeholder="https://example.com 或 http://10.0.0.2:5666"
                              />
                            </div>
                            <div className="field" style={{ flex: 1, marginTop: 0 }}>
                              <label htmlFor="es-expect-status">期望状态码</label>
                              <InputNumber
                                id="es-expect-status"
                                min={100}
                                max={599}
                                style={{ width: "100%" }}
                                placeholder="2xx/3xx"
                                value={activeCheck.expectStatus ?? null}
                                onChange={(v) => {
                                  if (err) setErr("");
                                  setItem({
                                    ...item,
                                    check: {
                                      ...activeCheck,
                                      type: "http",
                                      expectStatus: v ? Number(v) : undefined,
                                    },
                                  });
                                }}
                              />
                            </div>
                          </div>
                        ) : (
                          <div className="row" style={{ gap: 8 }}>
                            <div className="field" style={{ flex: 2, marginTop: 0 }}>
                              <label htmlFor="es-host">Host</label>
                              <Input
                                id="es-host"
                                value={activeCheck.host}
                                onChange={(e) => {
                                  if (err) setErr("");
                                  setItem({ ...item, check: { ...activeCheck, type: "tcp", host: e.target.value } });
                                }}
                                placeholder="192.168.1.2"
                              />
                            </div>
                            <div className="field" style={{ flex: 1, marginTop: 0 }}>
                              <label htmlFor="es-port">Port</label>
                              <InputNumber
                                id="es-port"
                                min={1}
                                max={65535}
                                style={{ width: "100%" }}
                                value={activeCheck.port}
                                onChange={(v) => {
                                  if (err) setErr("");
                                  setItem({ ...item, check: { ...activeCheck, type: "tcp", port: Number(v || 0) } });
                                }}
                              />
                            </div>
                          </div>
                        )}
                      </>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </form>

      {/* 图标裁剪与图标库浮层放在 drawer 外部，避免 backdrop-filter 截断 fixed 视口居中 */}
      {cropSrc && (
        <IconCropModal
          src={cropSrc}
          onClose={() => setCropSrc(null)}
          onDone={(dataUrl) => {
            markUserPickedIcon(true);
            setItem((prev) => ({ ...prev, icon: dataUrl }));
            setCropSrc(null);
            toast("图标已裁剪完成");
            void uploadDataUrlAsIcon(dataUrl).then((stored) => {
              if (stored !== dataUrl) {
                setItem((prev) => (prev.icon === dataUrl ? { ...prev, icon: stored } : prev));
              }
            });
          }}
        />
      )}

      {showLibModal && (
        <IconLibraryModal
          onClose={() => setShowLibModal(false)}
          onPick={(entry) => {
            markUserPickedIcon(true);
            setItem((prev) => ({
              ...prev,
              icon: `brand:${entry.slug}`,
              name: prev.name.trim() ? prev.name : entry.name,
              url: !isFolder && !prev.url.trim() && entry.site_url ? entry.site_url : prev.url,
            }));
          }}
        />
      )}
    </div>
  );
}
