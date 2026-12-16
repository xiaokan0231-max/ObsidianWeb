"use client";

import { useEffect, useMemo, useSyncExternalStore } from "react";
import { hydrateInterviewCompany, interviewDefaultSource, type InterviewCatalog, type InterviewContext, type InterviewCompanyProjection, type InterviewQualitySection, type InterviewReviewBlock, type InterviewReviewProjection } from "@/lib/interview-read-model";
import type { InterviewAnswerBlockReview, InterviewAnswerReview } from "@/lib/review-deep";
import type { InterviewAdvisory } from "@/lib/interview-advisory";
import type { Note } from "@/lib/notes";
import type { ReviewBlock } from "@/lib/review";
import type { InterviewTrends } from "@/lib/interview-trends.mjs";
import type { CalendarInterviewTarget } from "@/lib/calendar-interview";
import { ReadModelFetchError } from "./read-model-resource";
import type { CompanyOverview } from "@/lib/company-overview";
import { COMPANY_COMPARE_LIMIT } from "@/lib/company-compare";
import { applyInterviewPageTranslation, interviewPageTranslationTarget } from "@/lib/interview-page-translation";

export type InterviewView = "session" | "prep" | "review" | "insights" | "practice";
export type InterviewSelection = { sourcePath?: string; contextPath?: string; company?: string; paths?: string[]; overviewOnly?: boolean; calendar?: CalendarInterviewTarget };
type ReviewErrors = { blocks: Record<string, string>; sections: Record<string, string>; qualityBlocks: Record<string, string> };
export type InterviewRemoteReview = {
  projection: InterviewReviewProjection; blocks: Record<string, ReviewBlock>;
  quality: InterviewAnswerReview | null; advisory: InterviewAdvisory | null;
  qualityBlocks: Record<string, InterviewAnswerBlockReview>;
  sections: { quality: boolean; advisory: boolean }; errors: ReviewErrors;
  loadBlocks: (ids: string[], retry?: boolean) => Promise<void>;
  loadSection: (section: "quality" | "advisory", retry?: boolean) => Promise<void>;
  loadQualityBlock: (id: string, retry?: boolean) => Promise<void>;
};
export type JapaneseInterviewPage = { sourcePath: string; prep: Note; dependencies: Note[]; company: CompanyOverview | null };
type State = { notes: Note[]; history?: InterviewContext["history"]; companyContexts?: CompanyOverview[]; comparisonPaths?: string[]; japanese?: JapaneseInterviewPage; catalog: InterviewCatalog | null; digest: InterviewTrends | null; target: CalendarInterviewTarget | null; revision: string; fetchedAt: number | null; syncState: "ready" | "building" | "failed"; ready: boolean; loading: boolean; error: string; sourcePath: string; contextPath: string; review: InterviewRemoteReview | null };
type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

/** 正文、目录、分块各有独立缓存，迟到的 A 场请求不能覆盖刚选中的 B 场。 */
export function createInterviewContextResource(fetcher: Fetcher = fetch) {
  const initial: State = { notes: [], catalog: null, digest: null, target: null, revision: "", fetchedAt: null, syncState: "ready", ready: false, loading: false, error: "", sourcePath: "", contextPath: "", review: null };
  let state = initial;
  let activeView: InterviewView = "session";
  let activeSelection: InterviewSelection = {};
  let address = "";
  let generation = 0;
  let controller: AbortController | null = null;
  let pollTimer: ReturnType<typeof setTimeout> | null = null;
  let pollDeadline = 0;
  const listeners = new Set<() => void>();
  const noteCache = new Map<string, Note>();
  const blockCache = new Map<string, ReviewBlock>();
  const sectionCache = new Map<string, unknown>();
  const inFlight = new Map<string, Promise<unknown>>();
  const expiredReviewReads = new Set<string>();
  const writtenNotes = new Map<string, { note: Note; revision: string; sourcePath: string }>();
  const publish = (next: State) => { state = next; for (const listener of listeners) listener(); };
  async function json<T>(url: string, signal?: AbortSignal): Promise<T> {
    let response = await fetcher(url, { cache: "no-store", signal });
    const until = Date.now() + 60_000;
    while (response.status === 503 && response.headers.has("retry-after") && Date.now() < until) {
      const delay = Math.min(2_000, Math.max(250, Number(response.headers.get("retry-after")) * 1_000 || 1_000));
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => { signal?.removeEventListener("abort", abort); resolve(); }, delay);
        const abort = () => { clearTimeout(timer); reject(new DOMException("Aborted", "AbortError")); };
        if (signal?.aborted) abort();
        else signal?.addEventListener("abort", abort, { once: true });
      });
      response = await fetcher(url, { cache: "no-store", signal });
    }
    const value = await response.json();
    if (!response.ok) throw new ReadModelFetchError((value as { error?: string }).error || `面试资料读取失败（${response.status}）`, response.status);
    return value as T;
  }
  const endpoint = (path: string, revision: string, extra: Record<string, string>) => {
    const params = new URLSearchParams({ revision, ...extra });
    return `/api/interview/${path}?${params}`;
  };
  async function fullNote(path: string, revision: string, signal: AbortSignal) {
    const key = JSON.stringify([revision, path]);
    const cached = noteCache.get(key);
    if (cached) return cached;
    const payload = await json<{ note: Note }>(`/api/note?${new URLSearchParams({ path, revision })}`, signal);
    if (payload.note?.path !== path || typeof payload.note.content !== "string") throw new Error("完整笔记格式无效");
    noteCache.set(key, payload.note);
    return payload.note;
  }
  function remoteReview(projection: InterviewReviewProjection, revision: string, id: number): InterviewRemoteReview {
    const sourcePath = projection.source.path;
    const current = () => id === generation && state.review?.projection.source.path === sourcePath && state.revision === revision;
    const update = (patch: Partial<InterviewRemoteReview>) => { if (current() && state.review) publish({ ...state, review: { ...state.review, ...patch } }); };
    const localPending = new Set<string>();
    const requestOnce = <T,>(key: string, task: () => Promise<T>) => {
      const pending = inFlight.get(key) as Promise<T> | undefined;
      if (pending) return pending;
      const next = task().finally(() => { inFlight.delete(key); });
      inFlight.set(key, next);
      return next;
    };
    async function recoverReview(loadCurrent: (review: InterviewRemoteReview) => Promise<void>) {
      if (!current()) return;
      const refresh = query("review", activeSelection, true);
      const refreshGeneration = generation;
      await refresh;
      const next = state.review;
      if (generation === refreshGeneration && state.ready && state.revision !== revision && next?.projection.source.path === sourcePath) await loadCurrent(next);
    }
    async function load<T>(kind: keyof ReviewErrors, item: string, retry: boolean, task: (key: string) => Promise<T>, apply: (value: T, review: InterviewRemoteReview) => Partial<InterviewRemoteReview>, loadCurrent: (review: InterviewRemoteReview) => Promise<void>) {
      const review = state.review;
      if (!current() || !review) return;
      const key = JSON.stringify([revision, sourcePath, kind, item]);
      const errors = review.errors[kind];
      if (localPending.has(key) || (errors[item] && !retry)) return;
      localPending.add(key);
      try {
        // 过期请求的重试先刷新同一场，再读取失败项，避免重复请求已撤回的版本。
        if (retry && expiredReviewReads.has(key)) { await recoverReview(loadCurrent); return; }
        if (errors[item]) {
          const next = { ...errors };
          delete next[item];
          update({ errors: { ...review.errors, [kind]: next } });
        }
        // 共享的是这一版的资料，提交结果由每个等待者各自确认仍在对应场次。
        const value = await requestOnce(key, () => task(key));
        expiredReviewReads.delete(key);
        if (current() && state.review) update(apply(value, state.review));
      } catch (error) {
        if (current() && state.review) {
          const expired = error instanceof ReadModelFetchError && error.status === 409;
          if (expired) expiredReviewReads.add(key);
          const currentErrors = state.review.errors;
          update({ errors: { ...currentErrors, [kind]: { ...currentErrors[kind], [item]: error instanceof Error ? error.message : "章节读取失败" } } });
          if (expired && retry) await recoverReview(loadCurrent);
        }
      } finally { localPending.delete(key); }
    }
    const reviewData = <T,>(extra: Record<string, string>) => json<T>(endpoint("review", revision, { path: sourcePath, ...extra }), AbortSignal.timeout(65_000));
    const result: InterviewRemoteReview = {
      projection, blocks: {}, quality: null, advisory: null, qualityBlocks: {}, sections: { quality: false, advisory: false }, errors: { blocks: {}, sections: {}, qualityBlocks: {} },
      async loadBlocks(ids, retry = false) {
        const requested = [...new Set(ids)];
        const index = requested.length === 1 ? projection.blocks.findIndex((item) => item.id === requested[0]) : -1;
        const adjacent = !retry && index >= 0 ? projection.blocks.slice(Math.max(0, index - 1), index + 2).map((item) => item.id) : [];
        const needed = [...new Set([...requested, ...adjacent])].filter((block) => !state.review?.blocks[block] && projection.blocks.some((item) => item.id === block));
        await Promise.all(needed.map((block) => load("blocks", block, retry, async (key) => {
          const cached = blockCache.get(key);
          if (cached) return cached;
          const payload = await reviewData<{ revision: string; block: InterviewReviewBlock }>({ block });
          if (payload.revision !== revision || payload.block.sourcePath !== sourcePath || payload.block.block.id !== block) throw new Error("面试分块版本不一致，请刷新重试");
          blockCache.set(key, payload.block.block);
          return payload.block.block;
        }, (value, review) => ({ blocks: { ...review.blocks, [block]: value } }), (review) => review.loadBlocks([block]))));
      },
      async loadSection(section, retry = false) {
        if (state.review?.sections[section] || !(section === "quality" ? projection.hasQuality : projection.hasAdvisory)) return;
        await load("sections", section, retry, async (key) => {
          if (sectionCache.has(key)) return sectionCache.get(key);
          const payload = await reviewData<{ revision: string; section: InterviewQualitySection | InterviewAdvisory }>({ section });
          if (payload.revision !== revision) throw new Error("复盘章节版本不一致，请刷新重试");
          const value = section === "quality" ? qualityFromSection(payload.section as InterviewQualitySection) : payload.section;
          sectionCache.set(key, value);
          return value;
        }, (value, review) => ({ [section]: value, sections: { ...review.sections, [section]: true } }), (review) => review.loadSection(section));
      },
      async loadQualityBlock(block, retry = false) {
        const blocks = state.review?.quality?.blocks ?? [];
        const index = blocks.findIndex((item) => item.blockId === block);
        const ids = !retry && index >= 0 ? blocks.slice(Math.max(0, index - 1), index + 2).map((item) => item.blockId) : [block];
        await Promise.all(ids.filter((item) => !state.review?.qualityBlocks[item]).map((item) => load("qualityBlocks", item, retry, async (key) => {
          const cached = sectionCache.get(key) as InterviewAnswerBlockReview | undefined;
          if (cached) return cached;
          const payload = await reviewData<{ revision: string; section: InterviewAnswerBlockReview }>({ section: item });
          if (payload.revision !== revision || payload.section.blockId !== item) throw new Error("回答评价章节版本不一致，请刷新重试");
          sectionCache.set(key, payload.section);
          return payload.section;
        }, (value, review) => ({ qualityBlocks: { ...review.qualityBlocks, [item]: value } }), (review) => review.loadQualityBlock(item))));
      },
    };
    return result;
  }
  async function query(view: InterviewView, selection: InterviewSelection, force = false, polling = false) {
    const key = JSON.stringify([view, selection]);
    const previousView = activeView;
    activeView = view; activeSelection = selection;
    if (!force && key === address && (state.loading || state.ready)) return;
    const changedSelection = key !== address;
    address = key;
    if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
    if (!polling) pollDeadline = Date.now() + 60_000;
    const id = ++generation;
    controller?.abort();
    controller = new AbortController();
    const cancelSignal = controller.signal;
    const signal = view === "insights" ? AbortSignal.any([cancelSignal, AbortSignal.timeout(65_000)]) : cancelSignal;
    // 刷新本场时保留已展开章节；对比选择与正文一起换版，加载中先反映明确选中的案件。
    const clearSelection = changedSelection && (view !== "insights" || previousView !== view);
    const previous = clearSelection ? initial : state;
    const requestedComparison = view === "insights" && selection.paths
      ? [...new Set(selection.paths.filter(Boolean))].slice(0, COMPANY_COMPARE_LIMIT) : undefined;
    publish({ ...previous, comparisonPaths: requestedComparison ?? previous.comparisonPaths, ready: false, loading: true, error: "" });
    try {
      const catalogParams = new URLSearchParams({ view });
      for (const field of ["sourcePath", "contextPath", "company"] as const) if (selection[field]) catalogParams.set(field, selection[field]!);
      for (const path of requestedComparison ?? []) catalogParams.append("selected", path);
      const payload = await json<{ revision: string; catalog: InterviewCatalog; syncState?: "building" | "failed" }>(`/api/interview/catalog?${catalogParams}`, signal);
      if (id !== generation) return;
      const { revision, catalog } = payload;
      if (catalog?.kind !== "interview-catalog" || typeof revision !== "string") throw new Error("面试目录格式无效");
      let target: CalendarInterviewTarget | null = null;
      if (selection.calendar) {
        const requested = selection.calendar;
        const extra: Record<string, string> = { view: requested.view, date: requested.date, event: requested.sourcePath,
          company: requested.company, round: requested.label, case: requested.caseId };
        if (requested.time) extra.time = requested.time;
        if (requested.path) extra[requested.view === "session" ? "prep" : "review"] = requested.path;
        const resolved = await json<{ revision: string; target: CalendarInterviewTarget }>(endpoint("target", revision, extra), signal);
        if (resolved.revision !== revision) throw new Error("日历场次版本不一致，请刷新重试");
        target = resolved.target;
      }
      const sourcePath = view === "session" ? target ? target.path || target.sourcePath
        : selection.overviewOnly && selection.contextPath ? selection.contextPath : interviewDefaultSource(catalog, selection)
        : view === "review" ? target ? target.path ?? "" : selection.sourcePath ?? "" : "";
      // 目录会额外返回明确选择的有效路径；已撤回的链接不再请求正文。
      const selectedComparisons = view === "insights"
        ? requestedComparison?.filter((path) => catalog.comparisons.some((item) => item.path === path)) ?? catalog.compareDefaults
        : undefined;
      const roots = view === "prep" ? catalog.libraryPaths : view === "practice" ? catalog.practicePaths
        : selectedComparisons ?? (sourcePath ? [sourcePath] : []);
      const [contexts, trendPayload] = await Promise.all([
        Promise.all([...new Set(roots)].map((path) => json<{ revision: string; context: InterviewContext; company?: InterviewCompanyProjection | null }>(endpoint("context", revision, { path }), signal))),
        view === "session" ? json<{ digest: InterviewTrends | null }>(endpoint("trends", revision, {}), signal) : Promise.resolve({ digest: null }),
      ]);
      if (contexts.some((item) => item.revision !== revision)) throw new Error("资料版本不一致，请刷新重试");
      const paths = [...new Set(contexts.flatMap((item) => item.context.paths))];
      // 单场译稿随已选场次读取，切换语言时沿用同版资料和当前页签。
      const session = view === "session" ? contexts.find((item) => item.context.source.path === sourcePath)?.context : undefined;
      const translation = session?.japanese;
      const localizedNotes = translation ? Promise.all([...new Set([translation.prepPath, ...translation.paths])]
        .map((path) => fullNote(path, revision, signal))).catch((error: unknown) => {
          if (signal.aborted || (error instanceof ReadModelFetchError && error.status === 409)) throw error;
          return null;
        }) : Promise.resolve(null);
      const [baseNotes, variants] = await Promise.all([Promise.all(paths.map((path) => fullNote(path, revision, signal))), localizedNotes]);
      let notes = baseNotes;
      for (const [path, written] of writtenNotes) {
        if (payload.syncState !== "building" && revision !== written.revision) { writtenNotes.delete(path); continue; }
        if (sourcePath !== written.sourcePath && view !== "practice") continue;
        notes = notes.some((item) => item.path === path) ? notes.map((item) => item.path === path ? written.note : item) : [...notes, written.note];
      }
      const companyProjections = contexts.flatMap((item) => item.company ? [item.company] : []);
      const companyContexts = companyProjections.length ? [...new Map(companyProjections.map((projection) => {
        const company = hydrateInterviewCompany(projection, notes);
        if (!company) throw new Error("本场公司材料版本不完整，请重新读取");
        return [company.note.path, company] as const;
      })).values()] : undefined;
      let japanese: JapaneseInterviewPage | undefined;
      if (translation && variants) {
        const prep = variants.find((note) => note.path === translation.prepPath);
        if (prep && interviewPageTranslationTarget(prep)?.prepPath === sourcePath) {
          const localized = new Map(notes.map((note) => [note.path, note]));
          for (const variant of variants) {
            const target = interviewPageTranslationTarget(variant);
            if (!target) { localized.set(variant.path, variant); continue; }
            if (target.prepPath !== sourcePath || target.sourcePath === sourcePath) continue;
            const canonical = localized.get(target.sourcePath);
            const translated = canonical && applyInterviewPageTranslation(canonical, variant);
            if (translated) localized.set(canonical.path, translated);
          }
          const dependencies = [...localized.values()];
          japanese = { sourcePath, prep, dependencies,
            company: translation.company ? hydrateInterviewCompany(translation.company, dependencies) : null };
        }
      }
      let review: InterviewRemoteReview | null = null;
      if (view === "review" && sourcePath) {
        const payload = await json<{ revision: string; review: InterviewReviewProjection }>(endpoint("review", revision, { path: sourcePath }), signal);
        if (payload.revision !== revision) throw new Error("复盘版本不一致，请刷新重试");
        review = remoteReview(payload.review, revision, id);
        const previous = state.review;
        if (previous?.projection.source.path === sourcePath) {
          if (state.revision === revision) review = { ...review, blocks: previous.blocks, quality: previous.quality, advisory: previous.advisory, qualityBlocks: previous.qualityBlocks, sections: previous.sections, errors: previous.errors };
          else {
            // 保存后先补齐仍在阅读的章节，再原位换版；句卡不会被 loading 卸载，未提交草稿也保留。
            const blocks = await Promise.all(Object.keys(previous.blocks).filter((block) => payload.review.blocks.some((item) => item.id === block))
              .map(async (block) => (await json<{ block: InterviewReviewBlock }>(endpoint("review", revision, { path: sourcePath, block }), signal)).block.block));
            review.blocks = Object.fromEntries(blocks.map((block) => [block.id, block]));
            for (const section of ["quality", "advisory"] as const) if (previous.sections[section] && (section === "quality" ? payload.review.hasQuality : payload.review.hasAdvisory)) {
              const value = (await json<{ section: InterviewQualitySection & InterviewAdvisory }>(endpoint("review", revision, { path: sourcePath, section }), signal)).section;
              if (section === "quality") review.quality = qualityFromSection(value);
              else review.advisory = value;
              review.sections[section] = true;
            }
            const availableQualityBlocks = new Set(review.quality?.blocks.map((block) => block.blockId));
            const qualityBlocks = await Promise.all(Object.keys(previous.qualityBlocks).filter((section) => availableQualityBlocks.has(section)).map(async (section) =>
              (await json<{ section: InterviewAnswerBlockReview }>(endpoint("review", revision, { path: sourcePath, section }), signal)).section));
            review.qualityBlocks = Object.fromEntries(qualityBlocks.map((block) => [block.blockId, block]));
          }
        }
      }
      if (id === generation) {
        if (revision !== state.revision) expiredReviewReads.clear();
        publish({ notes, companyContexts, history: session?.history, comparisonPaths: selectedComparisons, japanese, catalog, digest: trendPayload.digest, target, revision, fetchedAt: Date.now(), syncState: payload.syncState ?? "ready", ready: true, loading: false, error: "", sourcePath,
          contextPath: contexts[0]?.context.contextPath ?? "", review });
      }
      if (id === generation && payload.syncState === "building" && Date.now() < pollDeadline) pollTimer = setTimeout(() => {
        pollTimer = null; void query(view, selection, true, true);
      }, 1_000);
    } catch (error) {
      if (id !== generation || cancelSignal.aborted) return;
      if (error instanceof ReadModelFetchError && error.status === 409 && Date.now() < pollDeadline) {
        // 本地桥重启可能已回收旧正文快照；等同版目录和正文恢复，不把暂时不可读误报为没有准备稿。
        publish({ ...state, ready: false, loading: true, syncState: "building", error: "" });
        pollTimer = setTimeout(() => { pollTimer = null; void query(view, selection, true, true); }, 1_000);
        return;
      }
      publish({ ...state, loading: false, syncState: "failed", error: error instanceof Error ? error.message : "面试资料读取失败" });
    }
  }
  return {
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    getState: () => state, getServerState: () => initial,
    query,
    select(selection: InterviewSelection) { return query(activeView, selection); },
    refresh() { noteCache.clear(); sectionCache.clear(); blockCache.clear(); return query(activeView, activeSelection, true); },
    patchNote(note: Note) {
      // 写入应答只更新这一篇正文。派生投影在同步完成后按本场重新读取。
      for (const [key, cached] of noteCache) if (cached.path === note.path) noteCache.delete(key);
      writtenNotes.set(note.path, { note, revision: state.revision, sourcePath: state.sourcePath });
      publish({ ...state, notes: state.notes.some((item) => item.path === note.path)
        ? state.notes.map((item) => item.path === note.path ? note : item) : [...state.notes, note] });
      return query(activeView, activeSelection, true);
    },
    dispose() { generation++; controller?.abort(); if (pollTimer) clearTimeout(pollTimer); },
  };
}

/** 摘要保留筛选和标题所需的字段，详细评价只在对应问题展开后补齐。 */
function qualityFromSection(section: InterviewQualitySection): InterviewAnswerReview {
  return { ...section.review, blocks: section.blocks.map(({ missedCount, ...block }) => ({ ...block,
    interviewerIntentZh: "", askedPoints: [], answeredPoints: [], missedPoints: Array.from({ length: missedCount }, () => ""),
    evaluationZh: "", improvementZh: "", improvedAnswerJa: "" })) };
}

export function useInterviewContext(options: InterviewSelection & { enabled: boolean; view: InterviewView; today?: string }) {
  const resource = useMemo(() => createInterviewContextResource(), []);
  const state = useSyncExternalStore(resource.subscribe, resource.getState, resource.getServerState);
  const selectionKey = JSON.stringify({ sourcePath: options.sourcePath, contextPath: options.contextPath, company: options.company, paths: options.paths, overviewOnly: options.overviewOnly, calendar: options.calendar });
  useEffect(() => {
    if (options.enabled) void resource.query(options.view, JSON.parse(selectionKey), true);
  }, [resource, options.enabled, options.view, options.today, selectionKey]);
  useEffect(() => () => resource.dispose(), [resource]);
  return { ...state, select: resource.select, refresh: resource.refresh, patchNote: resource.patchNote };
}
