import { useMemo, useState } from "react";
import { Code2, Table2 } from "lucide-react";
import { parseDelimitedTable } from "@/utils/markdownParsers";

interface CsvTableViewerProps {
  content: string;
  fileName: string;
  /** 挂载在自适应缩放舞台内时取消内部固定高度裁切 */
  unboundedHeight?: boolean;
}

const NUMERIC_RE = /^-?\d+(\.\d+)?%?$/;
const INITIAL_VISIBLE_ROWS = 200;

export function CsvTableViewer({
  content,
  fileName,
  unboundedHeight = false,
}: CsvTableViewerProps) {
  const [rawMode, setRawMode] = useState(false);
  const [showAllRows, setShowAllRows] = useState(false);

  const delimiter = fileName.toLowerCase().endsWith(".tsv") ? "\t" : ",";
  const parsed = useMemo(
    () => parseDelimitedTable(content, delimiter),
    [content, delimiter]
  );

  if (parsed.headers.length === 0) {
    return (
      <div
        className="flex h-36 items-center justify-center rounded-lg border border-dashed text-xs"
        style={{
          borderColor: "var(--prism-border-default)",
          color: "var(--prism-text-muted)",
        }}
      >
        数据表内容为空
      </div>
    );
  }

  const hasMoreRows = parsed.rows.length > INITIAL_VISIBLE_ROWS && !showAllRows;
  const visibleRows = hasMoreRows
    ? parsed.rows.slice(0, INITIAL_VISIBLE_ROWS)
    : parsed.rows;

  return (
    <div className="flex flex-col gap-2">
      <div
        className="flex items-center justify-between text-[11px]"
        style={{ color: "var(--prism-text-muted)" }}
      >
        <span className="font-mono-heading">
          {parsed.rows.length} 行 × {parsed.headers.length} 列
          {hasMoreRows ? `（当前展示前 ${INITIAL_VISIBLE_ROWS} 行）` : ""}
        </span>
        <button
          type="button"
          onClick={() => setRawMode((v) => !v)}
          className="inline-flex cursor-pointer items-center gap-1 rounded-md border px-2 py-1 text-[11px] transition-colors duration-150 hover:opacity-90 focus-visible:outline-none focus-visible:ring-2"
          style={{
            borderColor: "var(--prism-border-default)",
            backgroundColor: "var(--prism-bg-pill)",
            color: "var(--prism-text-primary)",
          }}
        >
          {rawMode ? (
            <>
              <Table2
                className="h-3.5 w-3.5"
                style={{ color: "var(--prism-st-done-hex)" }}
                aria-hidden="true"
              />
              <span>表格视图</span>
            </>
          ) : (
            <>
              <Code2
                className="h-3.5 w-3.5"
                style={{ color: "var(--prism-accent)" }}
                aria-hidden="true"
              />
              <span>原始文本</span>
            </>
          )}
        </button>
      </div>

      {rawMode ? (
        <pre
          className={`font-mono-heading overflow-auto rounded-lg border p-3 text-xs leading-relaxed ${
            unboundedHeight ? "" : "max-h-[calc(100vh-330px)]"
          }`}
          style={{
            borderColor: "var(--prism-border-default)",
            backgroundColor: "var(--prism-bg-code)",
            color: "var(--prism-text-primary)",
          }}
        >
          {content}
        </pre>
      ) : (
        <div
          className={`overflow-auto rounded-lg border ${
            unboundedHeight ? "" : "max-h-[calc(100vh-330px)]"
          }`}
          style={{
            borderColor: "var(--prism-border-default)",
            backgroundColor: "var(--prism-bg-code)",
          }}
        >
          <table className="w-full border-collapse text-xs">
            <thead
              className="sticky top-0 z-10 backdrop-blur"
              style={{ backgroundColor: "var(--prism-bg-code-gutter)" }}
            >
              <tr>
                <th
                  className="border-b border-r px-2 py-1.5 text-right font-mono-heading text-[10px] font-medium"
                  style={{
                    borderColor: "var(--prism-border-default)",
                    color: "var(--prism-text-muted)",
                  }}
                >
                  #
                </th>
                {parsed.headers.map((header, idx) => (
                  <th
                    key={`${header}-${idx}`}
                    className="whitespace-nowrap border-b border-r px-2.5 py-1.5 text-left font-mono-heading text-[11px] font-semibold last:border-r-0"
                    style={{
                      borderColor: "var(--prism-border-default)",
                      color: "var(--prism-text-primary)",
                    }}
                  >
                    {header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visibleRows.map((row, rowIdx) => (
                <tr
                  key={rowIdx}
                  className="border-b transition-colors last:border-b-0"
                  style={{
                    borderColor: "var(--prism-border-subtle)",
                    backgroundColor:
                      rowIdx % 2 === 1 ? "var(--prism-bg-stripe)" : "transparent",
                  }}
                >
                  <td
                    className="border-r px-2 py-1.5 text-right font-mono-heading text-[10px]"
                    style={{
                      borderColor: "var(--prism-border-subtle)",
                      color: "var(--prism-text-muted)",
                    }}
                  >
                    {rowIdx + 1}
                  </td>
                  {parsed.headers.map((_, colIdx) => {
                    const cell = row[colIdx] ?? "";
                    const isNum = NUMERIC_RE.test(cell);
                    return (
                      <td
                        key={colIdx}
                        className={`whitespace-nowrap border-r px-2.5 py-1.5 last:border-r-0 ${
                          isNum ? "text-right font-mono-heading" : "text-left"
                        }`}
                        style={{
                          borderColor: "var(--prism-border-subtle)",
                          color: isNum
                            ? "var(--prism-num-fg)"
                            : "var(--prism-text-secondary)",
                        }}
                      >
                        {cell}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {!rawMode && hasMoreRows && (
        <button
          type="button"
          onClick={() => setShowAllRows(true)}
          className="cursor-pointer rounded-md border py-1.5 text-xs font-medium transition-colors hover:opacity-90"
          style={{
            borderColor: "var(--prism-accent-border)",
            backgroundColor: "var(--prism-accent-soft)",
            color: "var(--prism-accent-text)",
          }}
        >
          展开全部 {parsed.rows.length} 行数据
        </button>
      )}
    </div>
  );
}
