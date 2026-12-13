/* 退出编辑模式时放弃未保存改动的确认弹窗 */
import { Button, Modal } from "antd";

export function DiscardAdminModal(props: {
  open: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Modal
      open={props.open}
      centered
      width={380}
      title="放弃未保存的编辑？"
      onCancel={props.onCancel}
      footer={[
        <Button key="cancel" onClick={props.onCancel}>
          继续编辑
        </Button>,
        <Button key="confirm" type="primary" danger onClick={props.onConfirm}>
          确定放弃
        </Button>,
      ]}
    >
      <p style={{ margin: "8px 0 4px", fontSize: 13.5, lineHeight: 1.6, color: "var(--panel-muted)" }}>
        将还原本次编辑模式中对卡片、分组和组件的所有未保存改动，此操作无法撤销。
      </p>
    </Modal>
  );
}
