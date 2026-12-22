/* 基于 Tiptap v3 的隔离封装富文本/Markdown 笔记编辑器（支持桌面极简+划词 BubbleMenu 与完整工具栏双模式） */
import { useEffect, useRef } from "react";
import { Tip } from "./Tip";
import { Node, mergeAttributes } from "@tiptap/core";
import { EditorContent, useEditor } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import StarterKit from "@tiptap/starter-kit";
import Placeholder from "@tiptap/extension-placeholder";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import Highlight from "@tiptap/extension-highlight";

const NoteImage = Node.create({
  name: "image",
  group: "block",
  draggable: true,
  selectable: true,
  atom: true,
  addAttributes() {
    return {
      src: { default: null },
      alt: { default: null },
    };
  },
  parseHTML() {
    return [{ tag: "img[src]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["img", mergeAttributes({ class: "tiptap-img" }, HTMLAttributes)];
  },
});

export type NoteEditorMode = "compact" | "full";

/** 将旧版纯文本笔记安全转换为 Tiptap HTML，保留换行 */
export function normalizeNoteContent(raw: string): string {
  const s = raw || "";
  if (!s.trim()) return "";
  if (/^\s*<[a-z][\s\S]*>/i.test(s)) return s;
  const esc = (t: string) =>
    t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return s
    .split(/\r?\n/)
    .map((line) => (line ? `<p>${esc(line)}</p>` : "<p></p>"))
    .join("");
}

export function RichNoteEditor(props: {
  value: string;
  onChange: (html: string) => void;
  mode?: NoteEditorMode;
  placeholder?: string;
  onUploadImage?: (file: File) => Promise<string | null>;
}) {
  const mode = props.mode ?? "compact";
  const normalized = normalizeNoteContent(props.value);
  const imgInputRef = useRef<HTMLInputElement>(null);
  const uploadRef = useRef(props.onUploadImage);
  uploadRef.current = props.onUploadImage;
  const editorRef = useRef<ReturnType<typeof useEditor> | null>(null);

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
      }),
      NoteImage,
      Placeholder.configure({
        placeholder: props.placeholder || "随手记录，支持 # 标题、- [ ] 待办、**加粗**…",
      }),
      TaskList,
      TaskItem.configure({ nested: true }),
      Highlight.configure({ multicolor: false }),
    ],
    content: normalized,
    editorProps: {
      handlePaste: (_view, event) => {
        const uploader = uploadRef.current;
        if (!uploader) return false;
        const files = Array.from(event.clipboardData?.files || []).filter((f) => f.type.startsWith("image/"));
        if (files.length === 0) return false;
        event.preventDefault();
        void (async () => {
          for (const f of files.slice(0, 3)) {
            const url = await uploader(f);
            if (url && editorRef.current) {
              editorRef.current.chain().focus().insertContent({ type: "image", attrs: { src: url, alt: f.name || "" } }).run();
            }
          }
        })();
        return true;
      },
    },
    onUpdate: ({ editor: ed }) => {
      props.onChange(ed.isEmpty ? "" : ed.getHTML());
    },
  });
  editorRef.current = editor;

  // 外部（如弹窗与卡片之间）同步更新内容，但跳过正在输入中的编辑器自身
  useEffect(() => {
    if (!editor) return;
    if (editor.isFocused) return;
    const current = editor.isEmpty ? "" : editor.getHTML();
    if (normalized !== current) {
      editor.commands.setContent(normalized || "", { emitUpdate: false });
    }
  }, [editor, normalized]);

  if (!editor) return null;

  const btnCls = (active: boolean) => `tiptap-btn${active ? " on" : ""}`;

  return (
    <div className={`tiptap-wrap tiptap-${mode}`}>
      {mode === "full" && (
        <div className="tiptap-toolbar" role="toolbar" aria-label="笔记格式工具栏">
          <Tip title="一级标题 (# )">
            <button
              type="button"
              className={btnCls(editor.isActive("heading", { level: 1 }))}
              onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}
            >
              H1
            </button>
          </Tip>
          <Tip title="二级标题 (## )">
            <button
              type="button"
              className={btnCls(editor.isActive("heading", { level: 2 }))}
              onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
            >
              H2
            </button>
          </Tip>
          <span className="tiptap-sep" />
          <Tip title="加粗 (Ctrl+B)">
            <button
              type="button"
              className={btnCls(editor.isActive("bold"))}
              onClick={() => editor.chain().focus().toggleBold().run()}
            >
              <b>B</b>
            </button>
          </Tip>
          <Tip title="斜体 (Ctrl+I)">
            <button
              type="button"
              className={btnCls(editor.isActive("italic"))}
              onClick={() => editor.chain().focus().toggleItalic().run()}
            >
              <i>I</i>
            </button>
          </Tip>
          <Tip title="删除线">
            <button
              type="button"
              className={btnCls(editor.isActive("strike"))}
              onClick={() => editor.chain().focus().toggleStrike().run()}
            >
              <s>S</s>
            </button>
          </Tip>
          <Tip title="高亮">
            <button
              type="button"
              className={btnCls(editor.isActive("highlight"))}
              onClick={() => editor.chain().focus().toggleHighlight().run()}
            >
              高亮
            </button>
          </Tip>
          <span className="tiptap-sep" />
          <Tip title="待办清单 (- [ ] )">
            <button
              type="button"
              className={btnCls(editor.isActive("taskList"))}
              onClick={() => editor.chain().focus().toggleTaskList().run()}
            >
              ☑ 待办
            </button>
          </Tip>
          <Tip title="无序列表 (- )">
            <button
              type="button"
              className={btnCls(editor.isActive("bulletList"))}
              onClick={() => editor.chain().focus().toggleBulletList().run()}
            >
              • 列表
            </button>
          </Tip>
          <Tip title="有序列表 (1. )">
            <button
              type="button"
              className={btnCls(editor.isActive("orderedList"))}
              onClick={() => editor.chain().focus().toggleOrderedList().run()}
            >
              1. 列表
            </button>
          </Tip>
          <Tip title="引用 (> )">
            <button
              type="button"
              className={btnCls(editor.isActive("blockquote"))}
              onClick={() => editor.chain().focus().toggleBlockquote().run()}
            >
              引用
            </button>
          </Tip>
          <Tip title="代码块 (```)">
            <button
              type="button"
              className={btnCls(editor.isActive("codeBlock"))}
              onClick={() => editor.chain().focus().toggleCodeBlock().run()}
            >
              代码
            </button>
          </Tip>
          {props.onUploadImage && (
            <>
              <input
                ref={imgInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/avif,image/gif"
                style={{ display: "none" }}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (!file || !props.onUploadImage) return;
                  void props.onUploadImage(file).then((url) => {
                    if (url) {
                      editor.chain().focus().insertContent({ type: "image", attrs: { src: url, alt: file.name || "" } }).run();
                    }
                  });
                }}
              />
              <Tip title="插入图片（上传至 R2）">
                <button
                  type="button"
                  className="tiptap-btn"
                  onClick={() => imgInputRef.current?.click()}
                >
                  🖼 图片
                </button>
              </Tip>
            </>
          )}
          <span className="tiptap-sep" />
          <Tip title="撤销 (Ctrl+Z)">
            <button
              type="button"
              className="tiptap-btn"
              disabled={!editor.can().undo()}
              onClick={() => editor.chain().focus().undo().run()}
            >
              撤销
            </button>
          </Tip>
          <Tip title="重做 (Ctrl+Y)">
            <button
              type="button"
              className="tiptap-btn"
              disabled={!editor.can().redo()}
              onClick={() => editor.chain().focus().redo().run()}
            >
              重做
            </button>
          </Tip>
        </div>
      )}

      {mode === "compact" && (
        <BubbleMenu
          editor={editor}
          appendTo={() => document.body}
          options={{ placement: "top", offset: 6, strategy: "fixed" }}
        >
          <div className="tiptap-bubble" role="toolbar" aria-label="快捷格式">
            <button
              type="button"
              className={btnCls(editor.isActive("bold"))}
              onClick={() => editor.chain().focus().toggleBold().run()}
              title="加粗"
            >
              <b>B</b>
            </button>
            <button
              type="button"
              className={btnCls(editor.isActive("italic"))}
              onClick={() => editor.chain().focus().toggleItalic().run()}
              title="斜体"
            >
              <i>I</i>
            </button>
            <button
              type="button"
              className={btnCls(editor.isActive("strike"))}
              onClick={() => editor.chain().focus().toggleStrike().run()}
              title="删除线"
            >
              <s>S</s>
            </button>
            <button
              type="button"
              className={btnCls(editor.isActive("highlight"))}
              onClick={() => editor.chain().focus().toggleHighlight().run()}
              title="高亮"
            >
              高亮
            </button>
            <button
              type="button"
              className={btnCls(editor.isActive("taskList"))}
              onClick={() => editor.chain().focus().toggleTaskList().run()}
              title="待办清单"
            >
              ☑
            </button>
          </div>
        </BubbleMenu>
      )}

      <EditorContent editor={editor} className="tiptap-scroll" />
    </div>
  );
}
