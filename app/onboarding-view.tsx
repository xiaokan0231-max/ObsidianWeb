"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { findInterviewPrepDocs } from "@/lib/interview-prep-doc";
import type { OnboardingCatalogPage } from "@/lib/interview-read-model";
import type { Note } from "@/lib/notes";
import { OPEN_NOTE_LABEL } from "@/lib/ui-labels";
import { readNoteDetail } from "./note-detail-resource";
import { onboardingCopy } from "./onboarding-copy";
import OnboardingSession from "./onboarding-session";
import { readReadModelJSON } from "./read-model-resource";
import { useUiLocale } from "./ui-locale";
import { textCodec, useUrlState, writeUrlParam } from "./use-url-state";

type OnboardingViewProps = {
  /** 外壳的刷新计数：回到页面、按 R 重读时加一，名单和正文跟着重取。 */
  revision?: number;
  today: string;
  onOpenSource: (path: string, revision?: string) => void;
  onOpenWiki: (target: string, section?: string) => void;
};

/** 名单只取面试目录里的入职准备条目。重取期间保留上一版，免得整页闪成「读取中」。 */
function useOnboardingCatalog(refreshVersion: number | undefined) {
  const [attempt, setAttempt] = useState(0);
  const key = `${refreshVersion ?? 0}:${attempt}`;
  const [result, setResult] = useState<{ key: string; page: OnboardingCatalogPage | null; error: string }>({ key: "", page: null, error: "" });
  useEffect(() => {
    const controller = new AbortController();
    void readReadModelJSON<OnboardingCatalogPage>("/api/interview/onboarding", controller.signal, fetch,
      (progress) => { if (!controller.signal.aborted) setResult({ key: `${key}:building`, page: progress, error: "" }); })
      .then((page) => { if (!controller.signal.aborted) setResult({ key, page, error: "" }); })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setResult((current) => ({ key, page: current.page, error: error instanceof Error ? error.message : "资料读取失败" }));
      });
    return () => controller.abort();
  }, [key]);
  return { page: result.page, error: result.error, loading: result.key !== key, retry: useCallback(() => setAttempt((value) => value + 1), []) };
}

/**
 * 主稿沿用名单的资料版本读取。刷新时同一份旧稿先留着、读完再换：
 * 整页卸载会丢掉读到一半的分册和滚动位置。返回实际读到的版本，打开原笔记时用它，抽屉里才是页面上这一版。
 */
function usePrepNote(path: string | null, revision: string | undefined) {
  const [attempt, setAttempt] = useState(0);
  const key = path && revision ? `${revision}:${path}:${attempt}` : "";
  const [result, setResult] = useState<{ key: string; path: string; note: Note | null; revision?: string; error: boolean }>({ key: "", path: "", note: null, error: false });
  useEffect(() => {
    if (!path || !revision) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(25_000)]);
    const requestKey = `${revision}:${path}:${attempt}`;
    void readNoteDetail(path, revision, signal)
      .then(({ note, revision: read }) => { if (!controller.signal.aborted) setResult({ key: requestKey, path, note, revision: read, error: false }); })
      .catch(() => {
        if (!controller.signal.aborted) setResult((current) => current.path === path
          ? { ...current, key: requestKey, error: true }
          : { key: requestKey, path, note: null, error: true });
      });
    return () => controller.abort();
  }, [path, revision, attempt]);
  const same = result.path === path;
  return {
    note: same ? result.note : null,
    revision: same ? result.revision : undefined,
    error: result.key === key && result.error,
    retry: useCallback(() => setAttempt((value) => value + 1), []),
  };
}

/**
 * 显示哪一份、地址要不要跟着改。默认打开的那一份写进地址：名单按修改时间排，刷新后排第一的可能换成别家，
 * 不能悄悄换掉正在读的稿。地址里那一份不在名单里时分两种：名单是最新版，就说明它真没了，换成排第一的并丢掉分册地址；
 * 名单还是旧快照（索引在建、没建成、读取出错），它可能只是刚写好还没进索引，先等，不改地址也不显示别家。
 */
export function onboardingChoice<T extends { path: string }>(items: readonly T[], chosen: string, current: boolean) {
  const named = chosen ? items.find((entry) => entry.path === chosen) ?? null : null;
  if (chosen && !named && !current) return { item: null, waiting: true, pin: null, dropPage: false };
  const item = named ?? items[0] ?? null;
  const pin = item && item.path !== chosen ? item.path : null;
  return { item, waiting: false, pin, dropPage: Boolean(pin && chosen) };
}

export default function OnboardingView({ revision: refreshVersion, today, onOpenSource, onOpenWiki }: OnboardingViewProps) {
  const { locale } = useUiLocale();
  const t = onboardingCopy(locale);
  const catalog = useOnboardingCatalog(refreshVersion);
  const page = catalog.page;
  // 外壳占着 prep：同一个键两边都写会互相覆盖，所以这里另用 doc。
  const [chosen, setChosen] = useUrlState("doc", "", textCodec);
  const items = page?.items ?? [];
  const current = !catalog.loading && !catalog.error && (page?.syncState ?? "ready") === "ready";
  const { item, waiting, pin, dropPage } = onboardingChoice(items, chosen, current);
  const detail = usePrepNote(item?.path ?? null, page?.revision);
  const doc = useMemo(() => detail.note
    ? findInterviewPrepDocs([detail.note]).find((entry) => entry.prepKind === "onboarding") ?? null : null, [detail.note]);
  const noteRevision = detail.revision ?? page?.revision;
  const openNote = useCallback((note: Note) => onOpenSource(note.path, noteRevision), [onOpenSource, noteRevision]);
  const choose = (path: string) => {
    // 分册编号是各家自己的：换一家时回到总览，不能把上一家的分册地址带过去。
    writeUrlParam("onboarding", null);
    setChosen(path);
  };
  useEffect(() => {
    if (!pin) return;
    if (dropPage) writeUrlParam("onboarding", null);
    setChosen(pin);
  }, [pin, dropPage, setChosen]);

  const picker = items.length > 1 ? <select aria-label={t("切换入职准备")} value={item?.path ?? chosen} onChange={(event) => choose(event.target.value)}>
    {!item && <option value={chosen} disabled>{t("正在读取入职准备…")}</option>}
    {items.map((entry) => <option key={entry.path} value={entry.path}>{entry.company || entry.title}</option>)}
  </select> : null;
  // 换一家的选择器在每种状态下都留着：一份读不出来时还能去读别家。它不放进朗读区，状态一变不会把选项也念一遍。
  const status = (role: "status" | "alert", body: ReactNode) => <div className="onboarding-status-page">
    {picker && <div className="onboarding-status-pick">{picker}</div>}<div role={role}>{body}</div>
  </div>;

  if (!page && catalog.error) return status("alert", <><h1>{t("入职准备读取失败")}</h1><p>{catalog.error}</p><button type="button" onClick={catalog.retry}>{t("重试")}</button></>);
  if (!page) return status("status", t("正在读取入职准备…"));
  if (waiting) return catalog.error || page.syncState === "failed"
    ? status("alert", <><p>{t("资料索引没有更新成功，先显示上一版。")}</p><button type="button" onClick={catalog.retry}>{t("重试")}</button></>)
    : status("status", <><p>{t("资料索引正在更新，先显示上一版。")}</p>{!catalog.loading && <button type="button" onClick={catalog.retry}>{t("重试")}</button>}</>);
  if (!item) {
    // 名单空着不一定是真没有：索引还在建或没建成时，空的是旧版，要照实说并给重试。
    if (page.syncState === "building") return status("status", <><p>{t("资料索引正在更新，先显示上一版。")}</p>{!catalog.loading && <button type="button" onClick={catalog.retry}>{t("重试")}</button>}</>);
    if (catalog.error || page.syncState === "failed") return status("alert", <><p>{t("资料索引没有更新成功，先显示上一版。")}</p><button type="button" onClick={catalog.retry}>{t("重试")}</button></>);
    return status("status", <><h1>{t("还没有入职准备")}</h1><p>{t("拿到内定、决定入职后写一份入职准备稿，这里就会出现。入职准备只保存在本机资料里，线上版不显示。")}</p></>);
  }
  if (!detail.note) return detail.error
    ? status("alert", <><h1>{t("入职准备读取失败")}</h1><button type="button" onClick={detail.retry}>{t("重试")}</button></>)
    : status("status", t("正在读取入职准备…"));
  if (!doc) return status("alert", <>
    <h1>{item.company || item.title}</h1>
    <p>{t("这份笔记认不出是入职准备稿，请打开原笔记检查格式。")}</p>
    <button type="button" onClick={() => onOpenSource(item.path, noteRevision)}>{t(OPEN_NOTE_LABEL)}</button>
  </>);

  const stale = detail.error ? t("正文没有更新成功，先显示上一版。")
    : catalog.error || page.syncState === "failed" ? t("资料索引没有更新成功，先显示上一版。")
      : page.syncState === "building" ? t("资料索引正在更新，先显示上一版。") : "";
  const retry = detail.error ? detail.retry : catalog.error ? catalog.retry : null;
  return <>
    {stale && <p className="onboarding-stale" role="status">{stale}{retry && <button type="button" onClick={retry}>{t("重试")}</button>}</p>}
    <OnboardingSession key={doc.note.path} doc={doc} today={today} onOpen={openNote} onOpenWiki={onOpenWiki}
      contextPicker={picker} companyAction={null} />
  </>;
}
