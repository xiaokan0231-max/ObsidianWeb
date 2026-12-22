"use client";

import type { ReactNode } from "react";
import { appViewHref, type AppView } from "./app-route";
import type { NavIconName, PrimaryNavigationItem } from "./navigation";
import { useUiLocale } from "./ui-locale";
import { useUiTheme } from "./ui-theme";
import "./styles/sidebar-footer.css";

/**
 * 侧栏左下角：下一场、数据源状态，以及设置、搜索、主题、语言、收起。
 * 这些原来占着每一页最上面一整行，正文因此总要往下让 64px；收到这里后桌面端不再有顶栏。
 * 「设置」和主导航同一套 `.side-nav a` 结构：折叠态的图标条、hover 名称气泡、当前页高亮都直接复用。
 * 单独成文件是为了外壳只多几行接线，样式也随这里加载。
 */
export default function SidebarFooter({
  items, view, onNavigate, onPreload, renderIcon,
  source, onReload, stats, onRebuildStats, next, onOpenNext, searchLabel, onSearch, children,
}: {
  items: readonly PrimaryNavigationItem[];
  view: AppView;
  onNavigate: (view: AppView) => void;
  onPreload: (view: AppView) => void;
  renderIcon: (name: NavIconName) => ReactNode;
  source: { label: string; title: string; state: "" | "loading" | "error" | "aged" };
  onReload: () => void;
  /** 只在统计待重算或正在重算时传。 */
  stats?: { label: string; title: string; busy: boolean };
  onRebuildStats: () => void;
  next?: { when: string; company: string; title: string };
  onOpenNext: () => void;
  searchLabel: string;
  onSearch: () => void;
  /** 侧栏的收起按钮。 */
  children?: ReactNode;
}) {
  const { theme, setTheme } = useUiTheme();
  const { locale, setLocale } = useUiLocale();
  const ja = locale === "ja";
  const dark = theme === "dark";
  const themeLabel = dark ? (ja ? "ライト表示にする" : "切换到浅色") : ja ? "ダーク表示にする" : "切换到暗色";
  const localeLabel = ja ? "切换到中文" : "日本語に切り替える";
  return (
    <div className="side-dock">
      {next && (
        <button type="button" className="dock-next" onClick={onOpenNext} title={next.title} aria-label={next.title}>
          <span aria-hidden="true">{renderIcon("actions")}</span>
          <span><em>{next.when}</em><strong>{next.company}</strong></span>
        </button>
      )}
      <div className="dock-status">
        <button type="button" className="dock-source" onClick={onReload} disabled={source.state === "loading"} title={source.title} aria-label={source.title}>
          <span className={`status-dot ${source.state}`} />
          <span>{source.label}</span>
        </button>
        {stats && <button type="button" className="dock-stats" onClick={onRebuildStats} disabled={stats.busy} title={stats.title}>{stats.label}</button>}
      </div>
      <div className="dock-tools">
        <nav className="side-nav side-nav-footer">
          {items.map((item) => {
            const active = item.views.includes(view);
            return (
              <a
                key={item.id}
                className={active ? "active" : ""}
                href={appViewHref(item.target)}
                onClick={(event) => {
                  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                  event.preventDefault();
                  onNavigate(item.target);
                }}
                onPointerEnter={() => onPreload(item.target)}
                onFocus={() => onPreload(item.target)}
                aria-current={active ? "page" : undefined}
                data-label={item.label}
              >
                <span className="nav-glyph" aria-hidden="true">{renderIcon(item.glyph)}</span>
                <span>{item.label}</span>
              </a>
            );
          })}
        </nav>
        <button type="button" className="dock-search" onClick={onSearch} title={searchLabel} aria-label={searchLabel}>
          <svg aria-hidden="true" viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
            <circle cx="8.5" cy="8.5" r="5.5" /><path d="m12.7 12.7 4.6 4.6" />
          </svg>
        </button>
        <button type="button" onClick={() => setTheme(dark ? "light" : "dark")} title={themeLabel} aria-label={themeLabel}>
          <span aria-hidden="true">{dark ? "☀" : "☾"}</span>
        </button>
        <button type="button" lang={ja ? "zh-CN" : "ja"} onClick={() => setLocale(ja ? "zh-CN" : "ja")} title={localeLabel} aria-label={localeLabel}>
          <span aria-hidden="true">{ja ? "中" : "日"}</span>
        </button>
        {children}
      </div>
    </div>
  );
}
