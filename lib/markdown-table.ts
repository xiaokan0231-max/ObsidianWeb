// 表格一行切成单元格。渲染器和入职准备的可视化共用同一套切法：两边各写一份，转义竖线和双链里的 | 迟早切得不一样。
export function tableCells(line: string): string[] {
  const source = line.trim().replace(/^\|/, "");
  const cells: string[] = [];
  let cell = "";
  let wiki = false;
  let codeFence = "";
  let trailingSeparator = false;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    trailingSeparator = false;
    // 代码里的反斜杠是原文；只移除保护表格竖线的转义，不能把代码本身压短。
    if (char === "\\" && (source[index + 1] === "|" || (!codeFence && source[index + 1] === "\\"))) {
      cell += source[index + 1];
      index += 1;
      continue;
    }
    if (!wiki && char === "`") {
      const marker = source.slice(index).match(/^`+/)![0];
      if (codeFence === marker) codeFence = "";
      // 未闭合的反引号仍是普通文本，不能把后续列全部吞进一个单元格。
      else if (!codeFence && [...source.slice(index + marker.length).matchAll(/`+/g)].some((match) => match[0] === marker)) codeFence = marker;
      cell += marker;
      index += marker.length - 1;
      continue;
    }
    if (!codeFence && source.slice(index, index + 2) === "[[" && source.indexOf("]]", index + 2) >= 0) wiki = true;
    if (!codeFence && source.slice(index, index + 2) === "]]") {
      wiki = false;
      cell += "]]";
      index += 1;
      continue;
    }
    if (char === "|" && !wiki && !codeFence) {
      cells.push(cell);
      cell = "";
      trailingSeparator = true;
    } else cell += char;
  }
  // 只去掉真正的末尾边界；空列和转义的竖线都必须保留。
  if (!trailingSeparator) cells.push(cell);
  return cells;
}
