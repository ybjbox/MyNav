/* 卡片编辑弹窗：服务卡片 / 文件夹两种类型；支持图标库选择、上传裁剪、跨分组移动 */
import { useEffect, useRef, useState } from "react";
import { Button, Input, InputNumber, Popconfirm, Segmented, Select, Switch } from "antd";
import { IconX, IconTrash, IconUpload, IconPlus, IconSliders, IconSearch, DynIcon, iconKeys } from "./icons";
import { api } from "../api/client";
import { newId } from "../lib/defaultConfig";
import { ICON_LIB_CATEGORIES, ICON_LIB_EVENT, loadIconLibrary, type IconLibraryCategory, type IconLibraryEntry } from "../lib/iconLibrary";
import { initTcpCheckFromUrl, validateTcpCheck } from "../lib/modalHelpers";
import { IconBlock } from "./IconBlock";
import { IconLibraryModal } from "./IconLibraryModal";
import { useStore } from "../state/store";
import { IconCropModal } from "./IconCropModal";
import type { ServiceItem, Group } from "../types";

export function EditServiceModal(props: {
  initial: ServiceItem | null; // null = 新建
  groups: Group[];
  groupId: string;
  onClose: () => void;
  onSave: (groupId: string, item: ServiceItem) => void;
  onDelete?: () => void;
  onManageIcons?: () => void;
  lockTypeAndGroup?: boolean;
}) {
  const { toast } = useStore();
  const isFolderInitial = !!props.initial && Array.isArray(props.initial.children);
  const [isFolder, setIsFolder] = useState(isFolderInitial);
  const [gid, setGid] = useState(props.groupId);
  const [item, setItem] = useState<ServiceItem>(
    props.initial
      ? JSON.parse(JSON.stringify(props.initial))
      : { id: newId("s"), name: "", url: "", desc: "", icon: "globe" },
  );
  const [withCheck, setWithCheck] = useState(!!props.initial?.check);
  const [err, setErr] = useState("");
  const [cropSrc, setCropSrc] = useState<string | null>(null);
  const [iconTab, setIconTab] = useState<"brand" | "glyph" | "custom">(
    props.initial?.icon && /^(https?:\/\/|data:)/.test(props.initial.icon) ? "custom"
      : props.initial?.icon?.startsWith("brand:") ? "brand"
        : props.initial?.icon && props.initial.icon !== "globe" ? "glyph"
          : "brand",
  );
  const [brandQuery, setBrandQuery] = useState("");
  const [brandCat, setBrandCat] = useState<"全部" | IconLibraryCategory>("全部");
  const [libEntries, setLibEntries] = useState<IconLibraryEntry[]>(() => loadIconLibrary());
  const [showLibModal, setShowLibModal] = useState(false);
  const [fetchingFavicon, setFetchingFavicon] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const sync = () => setLibEntries(loadIconLibrary());
    window.addEventListener(ICON_LIB_EVENT, sync);
    return () => window.removeEventListener(ICON_LIB_EVENT, sync);
  }, []);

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

  const handleToggleCheck = (checked: boolean) => {
    setWithCheck(checked);
    if (err) setErr("");
    if (checked) {
      setItem((prev) => ({
        ...prev,
        check: initTcpCheckFromUrl(prev.url, prev.check),
      }));
    }
  };

  const handleUrlChange = (nextUrl: string) => {
    if (err) setErr("");
    setItem((prev) => {
      let nextCheck = prev.check;
      if (withCheck && (!prev.check || !prev.check.host.trim())) {
        const parsed = initTcpCheckFromUrl(nextUrl);
        if (parsed.host) nextCheck = parsed;
      }
      return { ...prev, url: nextUrl, check: nextCheck };
    });
  };

  const setIconFromFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => setCropSrc(String(reader.result));
    reader.readAsDataURL(file);
  };

  const normalizeUrl = (raw: string): string | null => {
    const t = raw.trim();
    if (!t) return null;
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(t) && !/^https?:\/\//i.test(t)) return null;
    return /^https?:\/\//i.test(t) ? t : "https://" + t;
  };

  const save = () => {
    if (!item.name.trim()) { setErr("名称必填"); return; }
    if (!isFolder) {
      if (!item.url.trim()) { setErr("URL 必填"); return; }
      const url = normalizeUrl(item.url);
      if (!url) { setErr("URL 必须为 http:// 或 https:// 协议"); return; }
      const normalizedCheck = withCheck
        ? {
            type: "tcp" as const,
            host: (item.check?.host || "").trim(),
            port: Number(item.check?.port || 0),
          }
        : undefined;
      if (withCheck) {
        const checkErr = validateTcpCheck(normalizedCheck);
        if (checkErr) { setErr(checkErr); return; }
      }
      const next: ServiceItem = { ...item, name: item.name.trim(), url, check: normalizedCheck };
      props.onSave(gid, next);
    } else {
      const cleanKids: ServiceItem[] = [];
      for (const c of item.children || []) {
        if (!c.name.trim() && !c.url.trim()) continue;
        if (!c.name.trim() || !c.url.trim()) { setErr("文件夹子卡片名称与 URL 均不能为空"); return; }
        const url = normalizeUrl(c.url);
        if (!url) { setErr(`子卡片「${c.name}」的 URL 必须为 http:// 或 https:// 协议`); return; }
        cleanKids.push({ ...c, name: c.name.trim(), url });
      }
      const next: ServiceItem = { ...item, name: item.name.trim(), url: "", check: undefined, children: cleanKids };
      props.onSave(gid, next);
    }
    toast(props.initial ? "已更新（记得保存配置）" : "已添加（记得保存配置）");
    props.onClose();
  };

  const previewKids = (item.children || []).slice(0, 4);
  const previewSub = isFolder
    ? `文件夹 · ${(item.children || []).length} 张子卡片`
    : item.url.trim() || "填写网址后将在此展示预览";
  const tcpCheck = withCheck ? (item.check || initTcpCheckFromUrl(item.url)) : undefined;

  return (
    <div className="overlay show" role="dialog" aria-modal="true" aria-label="编辑卡片" onClick={(e) => { if (e.target === e.currentTarget) props.onClose(); }}>
      <form className="modal narrow modal-flex" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <div className="modal-head modal-head-sticky">
          <span className="t">{props.initial ? "编辑卡片" : "添加卡片"}</span>
          <button type="button" className="iconbtn close" aria-label="关闭" onClick={props.onClose}><IconX size={15} /></button>
        </div>

        <div className="modal-scroll-body">
          {/* 实时卡片效果预览条 */}
          <div className="edit-card-preview" aria-label="实时效果预览">
            {isFolder ? (
              <span className="edit-preview-folder">
                {previewKids.map((k) => (
                  <IconBlock className="mini-ico" key={k.id} url={k.url} name={k.name || "?"} icon={k.icon} size={13} />
                ))}
                {previewKids.length === 0 && <IconBlock className="mini-ico" url="" name={item.name || "F"} icon={item.icon || "folder"} size={14} />}
              </span>
            ) : (
              <IconBlock url={item.url} name={item.name || "N"} icon={item.icon} size={22} className="ico-block edit-preview-ico" />
            )}
            <div className="edit-preview-meta">
              <div className="edit-preview-name">{item.name.trim() || (isFolder ? "未命名文件夹" : "未命名卡片")}</div>
              <div className="edit-preview-sub">{previewSub}</div>
            </div>
          </div>

          {err && <div className="formerr" role="alert" style={{ marginTop: 10 }}>{err}</div>}

          {!props.lockTypeAndGroup && (
            <div className="field" style={{ marginTop: 12 }}>
              <label>类型</label>
              <Segmented
                value={isFolder ? "folder" : "service"}
                onChange={(v) => { setIsFolder(v === "folder"); if (err) setErr(""); }}
                options={[
                  { label: "服务卡片", value: "service" },
                  { label: "文件夹", value: "folder" },
                ]}
              />
            </div>
          )}

          <div className="field">
            <label htmlFor="es-name">名称</label>
            <Input
              id="es-name"
              autoFocus
              value={item.name}
              onChange={(e) => { if (err) setErr(""); setItem({ ...item, name: e.target.value }); }}
              placeholder={isFolder ? "例如：常用工具" : "例如 Jellyfin"}
            />
          </div>

          {!isFolder && (
            <>
              <div className="field">
                <label htmlFor="es-url">URL</label>
                <Input
                  id="es-url"
                  value={item.url}
                  onChange={(e) => handleUrlChange(e.target.value)}
                  placeholder="http://nas.local:8096"
                />
              </div>
              <div className="field">
                <label htmlFor="es-desc">描述（可选）</label>
                <Input
                  id="es-desc"
                  value={item.desc || ""}
                  onChange={(e) => setItem({ ...item, desc: e.target.value })}
                  placeholder="媒体库"
                />
              </div>
            </>
          )}

          <div className="field">
            <label>图标库{isFolder ? "（文件夹缩略用）" : ""}</label>
            <div style={{ marginBottom: 8 }}>
              <Segmented
                size="small"
                value={iconTab}
                onChange={(v) => setIconTab(v as "brand" | "glyph" | "custom")}
                options={[
                  { label: "常用网站", value: "brand" },
                  { label: "基础图形", value: "glyph" },
                  { label: "上传 / URL", value: "custom" },
                ]}
              />
            </div>

            {iconTab === "brand" && (
              <div>
                <div className="row" style={{ marginBottom: 8, gap: 8, flexWrap: "wrap" }}>
                  <Input
                    allowClear
                    prefix={<IconSearch size={13} />}
                    value={brandQuery}
                    onChange={(e) => setBrandQuery(e.target.value)}
                    placeholder="搜索网站（如 GitHub、哔哩哔哩、Docker）"
                    style={{ flex: 1, minWidth: 160 }}
                  />
                  <Button
                    size="small"
                    icon={<IconSliders size={12} />}
                    onClick={() => setShowLibModal(true)}
                  >
                    管理图标库
                  </Button>
                </div>
                <div style={{ marginBottom: 8, overflowX: "auto" }}>
                  <Segmented
                    size="small"
                    value={brandCat}
                    onChange={(v) => setBrandCat(v as "全部" | IconLibraryCategory)}
                    options={ICON_LIB_CATEGORIES}
                  />
                </div>
                <div className="iconlib-grid iconlib-picker-grid">
                  {libEntries.filter((b) => {
                    if (brandCat !== "全部" && b.category !== brandCat) return false;
                    const q = brandQuery.trim().toLowerCase();
                    if (!q) return true;
                    return b.name.toLowerCase().includes(q) || b.slug.toLowerCase().includes(q) || b.source.toLowerCase().includes(q);
                  }).map((b) => {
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
                          setItem((prev) => ({
                            ...prev,
                            icon: targetIcon,
                            name: prev.name.trim() ? prev.name : b.name,
                            url: !isFolder && !prev.url.trim() && b.site_url ? b.site_url : prev.url,
                          }));
                        }}
                        title={`${b.name}${b.source ? ` · 来源 ${b.source}` : ""}`}
                      >
                        <IconBlock url={b.site_url} name={b.name} icon={targetIcon} size={20} className="ico-block" />
                        <span className="iconlib-pick-name">{b.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {iconTab === "glyph" && (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, maxHeight: 150, overflow: "auto" }}>
                {iconKeys.map((k) => (
                  <Button
                    key={k}
                    size="small"
                    type={item.icon === k ? "primary" : "default"}
                    icon={<DynIcon name={k} size={13} />}
                    onClick={() => setItem({ ...item, icon: k })}
                  >
                    {k}
                  </Button>
                ))}
              </div>
            )}

            {iconTab === "custom" && (
              <div>
                <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                  <Input
                    value={/^(https?:|\/|data:)/.test(item.icon || "") ? item.icon! : ""}
                    onChange={(e) => setItem({ ...item, icon: e.target.value || "globe" })}
                    placeholder="粘贴图片路径或 DataURL（可选）"
                    style={{ flex: 1, minWidth: 160 }}
                  />
                  {!isFolder && /^https?:\/\//i.test(item.url.trim()) && (
                    <Button
                      loading={fetchingFavicon}
                      onClick={async () => {
                        setFetchingFavicon(true);
                        try {
                          const r = await api.fetchFavicon(item.url.trim());
                          setItem((prev) => ({ ...prev, icon: r.dataUrl }));
                          toast(`已抓取 ${r.host} 图标并转为本地数据`);
                        } catch (e) {
                          toast((e as Error).message, true);
                        } finally {
                          setFetchingFavicon(false);
                        }
                      }}
                    >
                      远程抓取
                    </Button>
                  )}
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
                  <Button icon={<IconUpload size={14} />} onClick={() => fileRef.current?.click()}>
                    上传裁剪
                  </Button>
                </div>
                {/^data:/.test(item.icon || "") && (
                  <div className="formhint" style={{ marginTop: 6 }}>✓ 已使用自定义裁剪图标（保存后生效）</div>
                )}
              </div>
            )}
          </div>

          {!props.lockTypeAndGroup && (
            <div className="field">
              <label>分组</label>
              <Select
                value={gid}
                onChange={(v) => setGid(v)}
                options={props.groups.map((g) => ({ label: g.name, value: g.id }))}
                style={{ width: "100%" }}
              />
            </div>
          )}

          {!isFolder && (
            <div className="field">
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
                <label style={{ margin: 0 }}>启用在线检测（采集器 TCP 探活，显示状态点）</label>
                <Switch checked={withCheck} onChange={handleToggleCheck} />
              </div>
              {withCheck && tcpCheck && (
                <div className="row" style={{ marginTop: 8, gap: 8 }}>
                  <Input
                    value={tcpCheck.host}
                    onChange={(e) => {
                      if (err) setErr("");
                      setItem({ ...item, check: { type: "tcp", host: e.target.value, port: tcpCheck.port } });
                    }}
                    placeholder="主机/IP（例如 192.168.1.2）"
                    style={{ flex: 1, minWidth: 0 }}
                  />
                  <InputNumber
                    min={1}
                    max={65535}
                    value={tcpCheck.port}
                    onChange={(v) => {
                      if (err) setErr("");
                      setItem({ ...item, check: { type: "tcp", host: tcpCheck.host, port: Number(v) || 0 } });
                    }}
                    placeholder="端口"
                    style={{ width: 108, flex: "none" }}
                  />
                </div>
              )}
            </div>
          )}

          {isFolder && (
            <div className="field">
              <label>文件夹内容（{item.children?.length || 0} 项）</label>
              {(item.children || []).map((c, i) => (
                <div className="folder-child-row" key={c.id}>
                  <Input
                    value={c.name}
                    placeholder="名称"
                    onChange={(e) => {
                      if (err) setErr("");
                      const kids = [...(item.children || [])];
                      kids[i] = { ...kids[i], name: e.target.value };
                      setItem({ ...item, children: kids });
                    }}
                  />
                  <Input
                    value={c.url}
                    placeholder="URL"
                    onChange={(e) => {
                      if (err) setErr("");
                      const kids = [...(item.children || [])];
                      kids[i] = { ...kids[i], url: e.target.value };
                      setItem({ ...item, children: kids });
                    }}
                  />
                  <Button
                    danger
                    size="small"
                    aria-label={`删除子卡片 ${c.name || i + 1}`}
                    icon={<IconTrash size={13} />}
                    onClick={() => {
                      setItem({ ...item, children: (item.children || []).filter((_, j) => j !== i) });
                    }}
                  />
                </div>
              ))}
              <Button size="small" icon={<IconPlus size={13} />} onClick={() => {
                setItem({ ...item, children: [...(item.children || []), { id: newId("s"), name: "", url: "", icon: "globe" }] });
              }}>添加子卡片</Button>
            </div>
          )}
        </div>

        <div className="formfoot modal-foot-sticky">
          {props.initial && props.onDelete && (
            <Popconfirm
              title={isFolder && (item.children?.length || 0) > 0
                ? `确定删除文件夹「${item.name}」及其中 ${item.children?.length} 张子卡片？`
                : `确定删除「${item.name || "该卡片"}」？`}
              okText="删除"
              cancelText="取消"
              okButtonProps={{ danger: true }}
              onConfirm={() => { props.onDelete!(); toast("已删除（记得保存配置）"); props.onClose(); }}
            >
              <Button
                danger
                icon={<IconTrash size={14} />}
                style={{ marginRight: "auto" }}
              >
                删除
              </Button>
            </Popconfirm>
          )}
          <Button onClick={props.onClose}>取消</Button>
          <Button type="primary" htmlType="submit">保存</Button>
        </div>

        {cropSrc && (
          <IconCropModal
            src={cropSrc}
            onClose={() => setCropSrc(null)}
            onDone={(dataUrl) => { setItem({ ...item, icon: dataUrl }); setCropSrc(null); toast("图标已裁剪，保存卡片后生效"); }}
          />
        )}
        {showLibModal && (
          <IconLibraryModal
            onClose={() => setShowLibModal(false)}
            onPick={(entry) => {
              setItem((prev) => ({
                ...prev,
                icon: `brand:${entry.slug}`,
                name: prev.name.trim() ? prev.name : entry.name,
                url: !isFolder && !prev.url.trim() && entry.site_url ? entry.site_url : prev.url,
              }));
            }}
          />
        )}
      </form>
    </div>
  );
}
