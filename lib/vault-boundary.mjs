/**
 * Vault の共通読取境界。
 * 「全消費者が同じノートを読む」のではなく、同じ分類から用途別 profile を選ぶ。
 */
export const HOUSING_FAVORITES_PATH = "80_AI分析/_找房收藏.md";
export const JOB_CASE_TYPE = "job-case";
// ra-batch は RA 広撒網応募（ra-batch-apply skill）が起票する案件。
// 「まとめて投げた中の1件」であることが後から効く——個別採点を経ていないので、
// 到達率を経路別に見るとき ai-reco と混ぜると母数の意味が変わる。
export const JOB_CASE_ORIGINS = ["ai-reco", "manual", "agent", "scout", "legacy", "ra-batch"];

const CONTROL_FILES = new Set(["AGENTS.md", "CLAUDE.md"]);
const GENERATED_TYPES = new Set([
  "ledger",
  "training-profile",
  "training-lesson",
  "training-log",
  "practice-log",
  "exam-log",
  "language-bank",
  "language-session-log",
  "language-coach-log",
  "language-exam-log",
  "language-curriculum",
  "language-batch-log",
  // 快練ログ：追記のみの解答記録（layer: user-action）。AI が引用する事実源ではない。
  "language-quick-log",
  "language-expression-course-progress",
]);
const AI_SOURCE_TYPES = new Set([
  "self",
  "company",
  JOB_CASE_TYPE,
  "transcript",
  "review",
  "mail",
  "application_log",
  "application_documents",
  "job_platform_sync",
  "deep-thought-evidence",
  "policy",
  "study",
  "material",
  "ai-report",
  "analysis",
]);

function normalizedPath(path) {
  return String(path ?? "").replaceAll("\\", "/").replace(/^\.\//, "");
}

export function isTemplatePath(path) {
  const value = normalizedPath(path);
  return value === "99_系统/模板" || value.startsWith("99_系统/模板/");
}

export function isArchivePath(path) {
  const value = normalizedPath(path);
  return value === "90_归档" || value.startsWith("90_归档/");
}

export function isControlPath(path) {
  return CONTROL_FILES.has(normalizedPath(path));
}

export function isOperationalPath(path) {
  const value = normalizedPath(path);
  if (!value || value.split("/").some((part) => part.startsWith("."))) return false;
  return !isTemplatePath(value) && !isArchivePath(value) && !isControlPath(value);
}

export function noteType(note) {
  return String(note?.frontmatter?.type ?? "note");
}

export function isCurrentPolicy(note) {
  return noteType(note) === "policy" && note?.frontmatter?.lifecycle === "current";
}

export function isGeneratedNote(note) {
  return GENERATED_TYPES.has(noteType(note));
}

export function includeRuntimeNote(note) {
  return isOperationalPath(note?.path);
}

/**
 * 入职分册和开工后随手记的笔记都放在「入职准备」目录。按位置认，不只看它自己写的类型：
 * 类型写错、漏写 publish 的草稿，正文也不能漏出去。
 */
function isOnboardingMaterial(note) {
  return /(?:^|\/)入职准备\//.test(normalizedPath(note?.path)) || note?.frontmatter?.material_kind === "onboarding-chapter";
}

// 本地资料可完整保留；明确标为不发布的笔记不能进入静态正文或派生索引。
export function includePublishedNote(note) {
  if (normalizedPath(note?.path) === HOUSING_FAVORITES_PATH || noteType(note) === "housing-favorites") return false;
  return includeRuntimeNote(note) && note?.frontmatter?.publish !== false && !isOnboardingMaterial(note);
}

export function includeAiSourceNote(note) {
  if (!includeRuntimeNote(note) || isGeneratedNote(note)) return false;
  const type = noteType(note);
  if (!AI_SOURCE_TYPES.has(type)) return false;
  if (type === "policy" && !isCurrentPolicy(note)) return false;
  // 手工策划的专项课程有自己的解析器和进度语义；放进通用 AI 来源会被
  // language-v1/道场再次拆成另一份词库，重新造成双重管理。
  if (type === "material" && note?.frontmatter?.material_kind === "language-expression-course") {
    return false;
  }
  // 入职分册讲的是公司和产品，不是本人事实：混进通用来源会让 AI 把客户和产品写成本人经历。
  return !isOnboardingMaterial(note);
}
