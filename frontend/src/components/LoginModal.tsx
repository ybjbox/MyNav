import React, { useEffect, useRef, useState } from "react";
import { Alert, Button, Input, Modal } from "antd";
import { isExtensionRuntime } from "../api/client";
import { IconActivity } from "./icons";
import { TurnstileBox } from "./TurnstileBox";
import { useStore } from "../state/store";

/** 账号密码登录弹窗（Ant Design Modal） */
export function LoginModal(props: { onClose: () => void }) {
  const { login, toast, turnstileSiteKey, turnstileRequired } = useStore();
  const [user, setUser] = useState("");
  const [pw, setPw] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState("");
  const [turnstileResetSeq, setTurnstileResetSeq] = useState(0);

  const needTurnstile = Boolean(turnstileSiteKey && turnstileRequired) && !isExtensionRuntime();
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const u = user.trim();
    if (!u || !pw || (needTurnstile && !turnstileToken)) return;
    setBusy(true);
    setErr("");
    try {
      await login(u, pw, needTurnstile ? turnstileToken : undefined);
      toast("已登录");
      props.onClose();
    } catch (ex) {
      if (mountedRef.current) {
        setErr((ex as Error).message || "登录失败");
      }
    } finally {
      if (mountedRef.current) {
        setBusy(false);
        if (needTurnstile) {
          setTurnstileToken("");
          setTurnstileResetSeq((n) => n + 1);
        }
      }
    }
  };

  return (
    <Modal
      open
      centered
      width={400}
      title={
        <span className="brand" style={{ gap: 8 }}>
          <span className="mark"><IconActivity size={15} strokeWidth={1.8} /></span>
          NAV
        </span>
      }
      onCancel={props.onClose}
      footer={[
        <Button key="cancel" onClick={props.onClose}>
          取消
        </Button>,
        <Button
          key="submit"
          type="primary"
          htmlType="submit"
          form="login-modal-form"
          loading={busy}
          disabled={!user.trim() || !pw || (needTurnstile && !turnstileToken)}
        >
          登录
        </Button>,
      ]}
    >
      <form id="login-modal-form" onSubmit={submit}>
        <div className="formhint" style={{ marginTop: 8 }}>
          使用账号与密码登录后，可编辑导航、查看监控数据与 AI 诊断
        </div>
        {err && <Alert type="error" showIcon title={err} style={{ marginBottom: 12 }} />}
        <div className="field">
          <label htmlFor="lg-user">账号</label>
          <Input
            id="lg-user"
            autoFocus
            autoComplete="username"
            placeholder="请输入登录账号"
            value={user}
            onChange={(e) => { if (err) setErr(""); setUser(e.target.value); }}
          />
        </div>
        <div className="field">
          <label htmlFor="lg-pw">密码</label>
          <Input.Password
            id="lg-pw"
            autoComplete="current-password"
            placeholder="请输入登录密码"
            value={pw}
            onChange={(e) => { if (err) setErr(""); setPw(e.target.value); }}
          />
        </div>
        {needTurnstile && turnstileSiteKey && (
          <TurnstileBox
            siteKey={turnstileSiteKey}
            action="login"
            resetSeq={turnstileResetSeq}
            onToken={setTurnstileToken}
          />
        )}
      </form>
    </Modal>
  );
}
