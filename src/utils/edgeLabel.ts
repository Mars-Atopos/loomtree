const TRAILING_BRACKET_RE =
  /\s*(?:（[^（）]*）|\([^()]*\)|【[^【】]*】|\[[^\[\]]*\])$/;

const PHASE_PREFIX_RE =
  /^(?:第?[一二三四五六七八九十0-9]+期|阶段\s*[0-9一二三四五六七八九十]+|PHASE\s*[0-9]+)$/i;

const MIDPOINT_SPLIT_RE = /^(.+?)\s*[·•]\s*(.+)$/;

const ENUM_PUNCT_RE = /[、，,;；与及]/;

function stripTrailingBrackets(input: string): string {
  let current = input.trim();
  while (TRAILING_BRACKET_RE.test(current)) {
    const next = current.replace(TRAILING_BRACKET_RE, "").trim();
    if (!next) break;
    current = next;
  }
  return current;
}

function isDigit(ch: string | undefined): boolean {
  return Boolean(ch && ch >= "0" && ch <= "9");
}

function splitPrimaryBeforeDescription(input: string): string {
  const text = input.trim();
  let earliest = -1;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    let isSep = false;

    if (ch === "：" || ch === "—" || ch === "｜" || ch === "|") {
      isSep = true;
    } else if (ch === ":") {
      // 跳过 URL 协议（://）与时间格式（如 08:30）
      const isProtocol = text.slice(i, i + 3) === "://";
      const isTime = isDigit(text[i - 1]) && isDigit(text[i + 1]);
      if (!isProtocol && !isTime) {
        isSep = true;
      }
    } else if (ch === "-" && text[i - 1] === " " && text[i + 1] === " ") {
      // 仅切分两侧带空格的说明破折号，不切 v0.1.0 / --precheck / SQL-E1
      isSep = true;
    }

    if (!isSep) continue;

    const leftCandidate = text.slice(0, i).trim();
    if (leftCandidate.length >= 2) {
      earliest = i;
      break;
    }
  }

  if (earliest === -1) return text;
  return stripTrailingBrackets(text.slice(0, earliest).trim());
}

/**
 * 提炼画布连线悬停浮标与无障碍标签使用的简短主标题：
 * 仅保留起终点卡片的核心名称，剥离尾部括号备注、冒号/破折号/竖线说明及冗长副标题，
 * 绝不夹带 distilledSummary、summary、goal 或 blockerReason。
 */
export function extractPrimaryEdgeTitle(
  rawTitle: string,
  fallback = ""
): string {
  const normalized = rawTitle.replace(/\s+/g, " ").trim();
  if (!normalized) return fallback.trim();

  const beforeDesc = splitPrimaryBeforeDescription(
    stripTrailingBrackets(normalized)
  );

  let result = beforeDesc;
  const midpointMatch = beforeDesc.match(MIDPOINT_SPLIT_RE);
  if (midpointMatch) {
    const left = midpointMatch[1].trim();
    const right = midpointMatch[2].trim();
    if (left && right) {
      if (PHASE_PREFIX_RE.test(left)) {
        result =
          !ENUM_PUNCT_RE.test(right) && right.length <= 8
            ? `${left} · ${right}`
            : left;
      } else if (left.length >= 4) {
        result = left;
      } else {
        result = splitPrimaryBeforeDescription(stripTrailingBrackets(right));
      }
    }
  }

  const trimmed = result.trim();
  return trimmed || normalized;
}

/** 生成连线无障碍标签，与悬停浮标口径保持一致（不含简介） */
export function formatEdgeAriaLabel(
  statusLabel: string,
  sourceTitle: string,
  targetTitle: string
): string {
  return `${statusLabel}：${sourceTitle} → ${targetTitle}`;
}
