/* 分组管理弹窗：新增 / 重命名 / 删除确认（Ant Design Modal） */
import React, { useState } from "react";
import { Button, Input, Modal } from "antd";

export type GroupDialogState =
  | { mode: "add" }
  | { mode: "rename"; gid: string; name: string }
  | { mode: "delete"; gid: string; name: string; count: number }
  | { mode: "delete-folder"; gid: string; itemId: string; name: string; count: number };

export function GroupModal(props: {
  state: GroupDialogState;
  onClose: () => void;
  onConfirm: (name?: string) => void;
}) {
  const { state } = props;
  const [name, setName] = useState(
    state.mode === "rename" ? state.name : state.mode === "add" ? "新分组" : "",
  );

  const isDelete = state.mode === "delete" || state.mode === "delete-folder";

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isDelete) {
      props.onConfirm();
      return;
    }
    const trimmed = name.trim();
    if (!trimmed) return;
    props.onConfirm(trimmed);
  };

  const title =
    state.mode === "add" ? "添加分组"
      : state.mode === "rename" ? "重命名分组"
        : state.mode === "delete-folder" ? "删除文件夹"
          : "删除分组";

  return (
    <Modal
      open
      centered
      width={400}
      title={title}
      onCancel={props.onClose}
      footer={[
        <Button key="cancel" onClick={props.onClose}>
          取消
        </Button>,
        isDelete ? (
          <Button key="ok" type="primary" danger htmlType="submit" form="group-modal-form">
            确认删除
          </Button>
        ) : (
          <Button key="ok" type="primary" htmlType="submit" form="group-modal-form" disabled={!name.trim()}>
            确定
          </Button>
        ),
      ]}
    >
      <form id="group-modal-form" onSubmit={submit}>
        {state.mode === "delete" ? (
          <div style={{ margin: "10px 0 6px", fontSize: 14, color: "var(--panel-muted)", lineHeight: 1.6 }}>
            确定删除分组「<b style={{ color: "var(--panel-fg)" }}>{state.name}</b>」及其包含的{" "}
            <b style={{ color: "var(--panel-fg)" }}>{state.count}</b> 张卡片吗？
          </div>
        ) : state.mode === "delete-folder" ? (
          <div style={{ margin: "10px 0 6px", fontSize: 14, color: "var(--panel-muted)", lineHeight: 1.6 }}>
            确定删除文件夹「<b style={{ color: "var(--panel-fg)" }}>{state.name}</b>」及其包含的{" "}
            <b style={{ color: "var(--panel-fg)" }}>{state.count}</b> 张子卡片吗？
          </div>
        ) : (
          <div className="field" style={{ marginTop: 12, marginBottom: 4 }}>
            <label htmlFor="grp-name">分组名称</label>
            <Input
              id="grp-name"
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="输入分组名称"
              maxLength={24}
            />
          </div>
        )}
      </form>
    </Modal>
  );
}
