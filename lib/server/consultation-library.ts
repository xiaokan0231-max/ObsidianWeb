import { readAllNotes } from "./obsidian";

export async function loadConsultationNotes(force = false) {
  // 面试材料和旧応募日台账分属两个范围，一次取齐可避免重复读取共同的笔记。
  return readAllNotes({ scope: ["interview", "jobs"], force });
}
