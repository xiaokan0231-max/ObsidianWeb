"use client";

import { useRef, useState } from "react";
import { useUiLocale } from "./ui-locale";
import "./styles/illustration.css";

const COPY = {
  "zh-CN": { zoom: "放大", close: "关闭", failed: "图片读取失败，说明与图源见下方" },
  ja: { zoom: "拡大", close: "閉じる", failed: "画像を読み込めません。説明と出典は下をご覧ください" },
};

/** 正文里的附件图：按原始尺寸显示（旧画面放大会糊），点开看全图；读不到时留下说明，不留破图。 */
export default function Illustration({ src, label }: { src: string; label: string }) {
  const copy = COPY[useUiLocale().locale];
  const dialog = useRef<HTMLDialogElement>(null);
  const [failed, setFailed] = useState(false);
  if (failed) return <span className="illustration-missing" role="status">{label} · {copy.failed}</span>;
  // 尺寸由附件决定，本机接口也不经过图片优化服务。
  // eslint-disable-next-line @next/next/no-img-element
  const picture = (alt: string, lazy: boolean) => <img src={src} alt={alt} loading={lazy ? "lazy" : undefined} decoding="async" onError={() => setFailed(true)} />;
  return <>
    <button type="button" className="illustration" aria-label={`${copy.zoom} ${label}`} onClick={() => dialog.current?.showModal()}>
      {/* 正文里的图立即载入：懒加载的图先占零高度，点脚注往下跳时边滚边撑开，落点会偏出屏幕。 */}
      {picture(label, false)}<span aria-hidden="true">⤢</span>
    </button>
    <dialog onKeyDown={(event) => {
      // 放大层可能开在抽屉或阅读层里，这一次 Esc 只关自己。
      if (event.key === "Escape") event.stopPropagation();
    }} ref={dialog} className="illustration-dialog" aria-label={label} onClick={(event) => {
      if (event.target === event.currentTarget) dialog.current?.close();
    }}>
      <div><strong>{label}</strong><button type="button" onClick={() => dialog.current?.close()}>{copy.close} ×</button></div>
      {picture("", true)}
    </dialog>
  </>;
}
