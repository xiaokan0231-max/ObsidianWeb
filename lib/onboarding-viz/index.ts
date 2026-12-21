import { vizSourceFailure, type VizBuild, type VizBuildContext, type VizBuildResult, type VizMainType, type VizSource } from "../onboarding-viz-spec.ts";
import { build as calendar } from "./calendar.ts";
import { build as day } from "./day.ts";
import { build as io } from "./io.ts";
import { build as matrix } from "./matrix.ts";
import { build as stations } from "./stations.ts";
import { build as timeline } from "./timeline.ts";
import { build as waffle } from "./waffle.ts";
import { build as words } from "./words.ts";

/** 主图类型 → build。附表没有自己的 build，只作为主图的输入。 */
export const VIZ_BUILDERS: Record<VizMainType, VizBuild<unknown>> = { stations, io, day, waffle, calendar, timeline, words, matrix };

/**
 * 页面和校验统一从这里构建：先看扫描时记下的结构问题，再交给类型自己的 build。
 * build 抛错也收成失败：一张图算错只该退回原表，不能把整页正文一起弄挂。
 */
export function buildViz(source: VizSource, ctx: VizBuildContext): VizBuildResult<unknown> {
  const failed = vizSourceFailure(source);
  if (failed) return failed;
  const type = source.marker.type;
  const builder = Object.hasOwn(VIZ_BUILDERS, type) ? VIZ_BUILDERS[type as VizMainType] : null;
  if (!builder) return { ok: false, reason: `「${type}」不能单独画图` };
  try {
    return builder(source, ctx);
  } catch (error) {
    return { ok: false, reason: `画图时出错：${error instanceof Error ? error.message : String(error)}` };
  }
}
