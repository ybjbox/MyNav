/* WeTab 风格图标裁剪器：支持拖拽定位、缩小留白/放大、左右 90° 旋转、20 色底色填充 → 输出 128×128 PNG dataURL */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "antd";
import { IconRefresh, IconX } from "./icons";
import { WETAB_CROP_BG_PALETTE, normalizeHexColor } from "../lib/iconStyle";

const OUT = 128; // 高清输出尺寸
const STAGE = 216; // 交互舞台尺寸
const MIN_SCALE = 0.4;
const MAX_SCALE = 3.5;

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

export function IconCropModal(props: {
  src: string;
  onClose: () => void;
  onDone: (dataUrl: string) => void;
}) {
  const imgRef = useRef<HTMLImageElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const colorInputRef = useRef<HTMLInputElement | null>(null);
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);

  const [scale, setScale] = useState(1);
  const [rotation, setRotation] = useState(0); // 0, 90, 180, 270
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [bgColor, setBgColor] = useState<string | "transparent">("transparent");
  const [dragging, setDragging] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");

  const onCloseRef = useRef(props.onClose);
  onCloseRef.current = props.onClose;

  useEffect(() => {
    setReady(false);
    setError("");
    setScale(1);
    setRotation(0);
    setOffset({ x: 0, y: 0 });
    setBgColor("transparent");

    const img = new Image();
    if (/^https?:\/\//i.test(props.src)) {
      img.crossOrigin = "anonymous";
    }
    img.onload = () => {
      imgRef.current = img;
      setReady(true);
    };
    img.onerror = () => {
      setError("图片加载失败或受跨域限制，请改用本地上传");
    };
    img.src = props.src;
    return () => {
      img.onload = null;
      img.onerror = null;
    };
  }, [props.src]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, []);

  const renderToCanvas = useCallback(
    (target: HTMLCanvasElement, size: number) => {
      const img = imgRef.current;
      if (!img) return;
      const ctx = target.getContext("2d");
      if (!ctx) return;

      ctx.clearRect(0, 0, size, size);
      if (bgColor !== "transparent") {
        ctx.fillStyle = bgColor;
        ctx.fillRect(0, 0, size, size);
      }

      // 基准缩放：按 contain 铺满（允许 scale < 1 留白配底色，也支持 scale > 1 放大裁切）
      const baseScale = Math.min(size / Math.max(1, img.width), size / Math.max(1, img.height));
      const drawW = img.width * baseScale * scale;
      const drawH = img.height * baseScale * scale;
      const ratio = size / STAGE;

      ctx.save();
      ctx.translate(size / 2 + offset.x * ratio, size / 2 + offset.y * ratio);
      ctx.rotate((rotation * Math.PI) / 180);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
      ctx.restore();
    },
    [bgColor, offset, rotation, scale],
  );

  useEffect(() => {
    if (ready && canvasRef.current) {
      renderToCanvas(canvasRef.current, STAGE);
    }
  }, [ready, renderToCanvas]);

  const onPointerDown = (e: React.PointerEvent) => {
    if (!ready) return;
    dragRef.current = { startX: e.clientX, startY: e.clientY, origX: offset.x, origY: offset.y };
    setDragging(true);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!dragRef.current) return;
    const maxShift = STAGE * 0.85;
    const nx = clamp(dragRef.current.origX + (e.clientX - dragRef.current.startX), -maxShift, maxShift);
    const ny = clamp(dragRef.current.origY + (e.clientY - dragRef.current.startY), -maxShift, maxShift);
    setOffset({ x: nx, y: ny });
  };

  const onPointerUp = () => {
    dragRef.current = null;
    setDragging(false);
  };

  const onWheel = (e: React.WheelEvent) => {
    if (!ready) return;
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.1 : -0.1;
    setScale((prev) => Number(clamp(prev + delta, MIN_SCALE, MAX_SCALE).toFixed(2)));
  };

  const handleReset = () => {
    setScale(1);
    setRotation(0);
    setOffset({ x: 0, y: 0 });
    setBgColor("transparent");
  };

  const handleDone = () => {
    if (!ready || !imgRef.current) return;
    const outCanvas = document.createElement("canvas");
    outCanvas.width = OUT;
    outCanvas.height = OUT;
    renderToCanvas(outCanvas, OUT);
    try {
      const dataUrl = outCanvas.toDataURL("image/png");
      props.onDone(dataUrl);
    } catch {
      setError("该外部图标不允许跨域导出，请改为本地上传或重新抓取");
    }
  };

  const isCustomColor =
    bgColor !== "transparent" &&
    !WETAB_CROP_BG_PALETTE.includes(normalizeHexColor(bgColor));

  return (
    <div
      className="overlay overlay-sub show"
      role="dialog"
      aria-modal="true"
      aria-label="图标裁剪"
      onClick={(e) => {
        if (e.target === e.currentTarget) props.onClose();
      }}
    >
      <div className="modal wetab-crop-modal">
        <div className="wetab-crop-head">
          <span className="wetab-crop-title">图标裁剪</span>
          <button
            type="button"
            className="wetab-crop-close"
            aria-label="关闭裁剪弹窗"
            onClick={props.onClose}
          >
            <IconX size={15} />
          </button>
        </div>

        {error ? (
          <div className="formerr" role="alert" style={{ marginTop: 12 }}>
            {error}
          </div>
        ) : (
          <>
            <div
              className="wetab-crop-stage"
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
              onWheel={onWheel}
              title="拖拽移动画面，滚轮缩放"
            >
              <canvas
                ref={canvasRef}
                width={STAGE}
                height={STAGE}
                className="wetab-crop-canvas"
                style={{ cursor: dragging ? "grabbing" : "grab" }}
              />
              {!ready && (
                <div className="wetab-crop-loading" role="status" aria-live="polite">
                  正在载入图标…
                </div>
              )}
            </div>

            {/* WeTab 工具条：左旋 / 右旋 / 重置 / 缩小 / 放大 */}
            <div className="wetab-crop-tools" role="toolbar" aria-label="裁剪控制">
              <div className="wetab-crop-toolgroup">
                <button
                  type="button"
                  className="wetab-tool-btn"
                  title="向左旋转 90°"
                  aria-label="向左旋转 90°"
                  disabled={!ready}
                  onClick={() => setRotation((r) => (r - 90 + 360) % 360)}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
                    <path d="M3 3v5h5" />
                  </svg>
                </button>
                <button
                  type="button"
                  className="wetab-tool-btn"
                  title="向右旋转 90°"
                  aria-label="向右旋转 90°"
                  disabled={!ready}
                  onClick={() => setRotation((r) => (r + 90) % 360)}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M21 12a9 9 0 1 1-3-6.7L21 8" />
                    <path d="M21 3v5h-5" />
                  </svg>
                </button>
              </div>

              <button
                type="button"
                className="wetab-tool-btn"
                title="重置位置与缩放"
                aria-label="重置"
                disabled={!ready}
                onClick={handleReset}
              >
                <IconRefresh size={15} />
              </button>

              <div className="wetab-crop-toolgroup">
                <button
                  type="button"
                  className="wetab-tool-btn"
                  title="缩小（可增加四周留白）"
                  aria-label="缩小"
                  disabled={!ready || scale <= MIN_SCALE}
                  onClick={() => setScale((s) => Number(clamp(s - 0.12, MIN_SCALE, MAX_SCALE).toFixed(2)))}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <circle cx="11" cy="11" r="7.5" />
                    <path d="m20.5 20.5-4.3-4.3M8 11h6" />
                  </svg>
                </button>
                <span className="wetab-crop-scale" aria-live="polite">
                  {Math.round(scale * 100)}%
                </span>
                <button
                  type="button"
                  className="wetab-tool-btn"
                  title="放大"
                  aria-label="放大"
                  disabled={!ready || scale >= MAX_SCALE}
                  onClick={() => setScale((s) => Number(clamp(s + 0.12, MIN_SCALE, MAX_SCALE).toFixed(2)))}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <circle cx="11" cy="11" r="7.5" />
                    <path d="m20.5 20.5-4.3-4.3M11 8v6M8 11h6" />
                  </svg>
                </button>
              </div>
            </div>

            {/* WeTab 2 行 × 10 列背景底色板（含透明底 + 18 色 + 自定义取色轮） */}
            <div className="wetab-swatch-grid" role="radiogroup" aria-label="背景底色">
              {WETAB_CROP_BG_PALETTE.map((swatch) => {
                const isTransparent = swatch === "transparent";
                const active = isTransparent
                  ? bgColor === "transparent"
                  : bgColor !== "transparent" && normalizeHexColor(bgColor) === swatch;
                const isLight = swatch === "#ffffff";
                return (
                  <button
                    key={swatch}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    aria-label={isTransparent ? "透明背景" : `背景色 ${swatch}`}
                    title={isTransparent ? "透明背景" : swatch}
                    className={`wetab-swatch${isTransparent ? " is-transparent" : ""}${isLight ? " is-light" : ""}${active ? " active" : ""}`}
                    style={isTransparent ? undefined : { background: swatch }}
                    onClick={() => setBgColor(swatch)}
                  />
                );
              })}
              <button
                type="button"
                className={`wetab-swatch is-rainbow${isCustomColor ? " active" : ""}`}
                title="自定义背景颜色"
                aria-label="自定义背景颜色"
                onClick={() => colorInputRef.current?.click()}
              >
                <input
                  ref={colorInputRef}
                  type="color"
                  className="wetab-color-native"
                  aria-label="选择自定义背景颜色"
                  value={bgColor === "transparent" ? "#3864ff" : normalizeHexColor(bgColor)}
                  onChange={(e) => setBgColor(normalizeHexColor(e.target.value))}
                />
              </button>
            </div>

            <Button
              type="primary"
              block
              size="large"
              autoInsertSpace={false}
              disabled={!ready}
              className="wetab-crop-submit"
              onClick={handleDone}
            >
              完成
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
