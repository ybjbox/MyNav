import React, { useEffect, useRef, useState } from "react";
import { Button, Input } from "antd";
import { isExtensionRuntime } from "../api/client";
import { IconX, IconActivity } from "./icons";
import { TurnstileBox } from "./TurnstileBox";
import { useStore } from "../state/store";

/** 账号密码登录弹窗 */
export function LoginModal(props: { onClose: () => void }) {
  const { login, toast, turnstileSiteKey } = useStore();
  const [user, setUser] = useState("");
  const [pw, setPw] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState("");
  const [turnstileResetSeq, setTurnstileResetSeq] = useState(0);

  const needTurnstile = Boolean(turnstileSiteKey) && !isExtensionRuntime();
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const onCloseRef = useRef(props.onClose);
  onCloseRef.current = props.onClose;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) onCloseRef.current();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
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
    <div className="overlay show" role="dialog" aria-modal="true" aria-label="账号登录" onClick={(e) => { if (e.target === e.currentTarget) props.onClose(); }}>
      <form className="modal narrow" onSubmit={submit}>
        <div className="modal-head">
          <span className="brand"><span className="mark"><IconActivity size={15} strokeWidth={1.8} /></span>NAV</span>
          <button type="button" className="iconbtn close" aria-label="关闭" onClick={props.onClose}><IconX size={15} /></button>
        </div>
        <div className="formhint" style={{ marginTop: 14 }}>使用账号与密码登录后，可编辑导航、查看监控数据与 AI 诊断</div>
        {err && <div className="formerr" role="alert">{err}</div>}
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
        <div className="formfoot">
          <Button onClick={props.onClose}>取消</Button>
          <Button type="primary" htmlType="submit" loading={busy} disabled={!user.trim() || !pw || (needTurnstile && !turnstileToken)}>登录</Button>
        </div>
      </form>
    </div>
  );
}
