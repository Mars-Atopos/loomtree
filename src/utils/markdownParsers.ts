export interface ChecklistItem {
  lineIndex: number;
  checked: boolean;
  text: string;
}

const NATURAL_PREFIX_RE = /^[\s【\[]*([A-Za-z]*)(\d+)(?:[\s:：.、)\]】-]|$)/;

/**
 * 清单自然序号升序排序（从小到大）：
 * 例如 M1 < M2 < M10，无明确编号时保持原文件行号升序，不修改磁盘原行序。
 */
export function compareChecklistNaturalAsc<T extends { text: string; lineIndex: number }>(
  a: T,
  b: T
): number {
  const ma = a.text.match(NATURAL_PREFIX_RE);
  const mb = b.text.match(NATURAL_PREFIX_RE);
  if (ma && mb) {
    const prefixA = ma[1].toUpperCase();
    const prefixB = mb[1].toUpperCase();
    if (prefixA !== prefixB) {
      return prefixA.localeCompare(prefixB);
    }
    const numA = Number(ma[2]);
    const numB = Number(mb[2]);
    if (Number.isFinite(numA) && Number.isFinite(numB) && numA !== numB) {
      return numA - numB;
    }
  }
  return a.lineIndex - b.lineIndex;
}

export interface TodoItem {
  lineIndex: number;
  checked: boolean;
  text: string;
  nodeId?: string;
  dueDate?: string;
  rawLine: string;
}

const CHECKBOX_RE = /^\s*[-*]\s+\[([ xX])\]\s+(.*)$/;
const NODE_REF_RE = /@([A-Za-z0-9_-]+)/;
const DUE_DATE_RE = /\bdue:(\d{4}-\d{2}-\d{2})\b/i;

export function parseRoadmapChecklist(markdown: string): ChecklistItem[] {
  if (!markdown.trim()) return [];
  const lines = markdown.split(/\r?\n/);
  const items: ChecklistItem[] = [];

  lines.forEach((line, idx) => {
    const match = line.match(CHECKBOX_RE);
    if (!match) return;
    items.push({
      lineIndex: idx,
      checked: match[1].toLowerCase() === "x",
      text: match[2].trim(),
    });
  });

  return items;
}

export function parseTodosMarkdown(markdown: string): TodoItem[] {
  if (!markdown.trim()) return [];
  const lines = markdown.split(/\r?\n/);
  const items: TodoItem[] = [];

  lines.forEach((line, idx) => {
    const match = line.match(CHECKBOX_RE);
    if (!match) return;
    const checked = match[1].toLowerCase() === "x";
    let text = match[2].trim();

    const nodeMatch = text.match(NODE_REF_RE);
    const dueMatch = text.match(DUE_DATE_RE);

    const nodeId = nodeMatch?.[1];
    const dueDate = dueMatch?.[1];

    if (nodeMatch) {
      text = text.replace(nodeMatch[0], "");
    }
    if (dueMatch) {
      text = text.replace(dueMatch[0], "");
    }
    text = text.replace(/\s{2,}/g, " ").trim();

    items.push({
      lineIndex: idx,
      checked,
      text,
      nodeId,
      dueDate,
      rawLine: line,
    });
  });

  return items;
}

export type DueUrgency = "overdue" | "today" | "upcoming" | "none";

export function classifyDueUrgency(dueDate?: string, checked?: boolean): DueUrgency {
  if (!dueDate || checked) return "none";
  const today = new Date();
  const yyyy = today.getFullYear();
  const mm = String(today.getMonth() + 1).padStart(2, "0");
  const dd = String(today.getDate()).padStart(2, "0");
  const todayStr = `${yyyy}-${mm}-${dd}`;

  if (dueDate < todayStr) return "overdue";
  if (dueDate === todayStr) return "today";
  return "upcoming";
}

export interface ParsedCsvTable {
  headers: string[];
  rows: string[][];
}

/** 轻量 RFC-4180 兼容 CSV/TSV 解析器（支持引号字段与转义双引号） */
export function parseDelimitedTable(raw: string, delimiter = ","): ParsedCsvTable {
  const cleaned = raw.replace(/^\uFEFF/, "").trim();
  if (!cleaned) return { headers: [], rows: [] };

  const records: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    const next = cleaned[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field.trim());
      field = "";
    } else if (ch === "\r" && next === "\n") {
      row.push(field.trim());
      records.push(row);
      row = [];
      field = "";
      i++;
    } else if (ch === "\n") {
      row.push(field.trim());
      records.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    records.push(row);
  }

  if (records.length === 0) return { headers: [], rows: [] };
  const [headers, ...rows] = records;
  return { headers, rows };
}

export function formatBytes(bytes?: number): string {
  if (bytes === undefined || bytes === null) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
