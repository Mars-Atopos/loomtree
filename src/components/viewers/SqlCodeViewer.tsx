import { useEffect, useRef, useState } from "react";
import { EditorState } from "@codemirror/state";
import { EditorView, lineNumbers } from "@codemirror/view";
import { sql } from "@codemirror/lang-sql";
import { defaultHighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { oneDark } from "@codemirror/theme-one-dark";
import { Check, Copy } from "lucide-react";
import { useThemeStore } from "@/store/useThemeStore";
import { drawStrokeAnimate } from "@/utils/springMotion";

interface SqlCodeViewerProps {
  content: string;
  language: "sql" | "code" | "other";
  fileName: string;
  /** 挂载在自适应缩放舞台内时取消固定高度限制 */
  unboundedHeight?: boolean;
}

function createPrismEditorTheme(unboundedHeight: boolean) {
  return EditorView.theme({
    "&": {
      fontSize: "12.5px",
      fontFamily: '"JetBrains Mono", "Cascadia Code", "Consolas", monospace',
      backgroundColor: "var(--prism-bg-code)",
      color: "var(--prism-text-primary)",
      borderRadius: "8px",
      border: "1px solid var(--prism-border-default)",
    },
    ".cm-scroller": {
      overflow: "auto",
      ...(unboundedHeight ? {} : { maxHeight: "calc(100vh - 330px)" }),
      minHeight: "180px",
      lineHeight: "1.62",
    },
    ".cm-gutters": {
      backgroundColor: "var(--prism-bg-code-gutter)",
      color: "var(--prism-text-muted)",
      borderRight: "1px solid var(--prism-border-subtle)",
    },
    ".cm-content": {
      padding: "10px 0",
    },
    ".cm-activeLine, .cm-activeLineGutter": {
      backgroundColor: "transparent",
    },
  });
}

export function SqlCodeViewer({
  content,
  language,
  fileName,
  unboundedHeight = false,
}: SqlCodeViewerProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const checkIconRef = useRef<SVGSVGElement | null>(null);
  const [copied, setCopied] = useState(false);
  const theme = useThemeStore((s) => s.theme);
  const isDark = useThemeStore((s) => s.isDark);

  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;

    const extensions = [
      lineNumbers(),
      isDark ? oneDark : syntaxHighlighting(defaultHighlightStyle),
      createPrismEditorTheme(unboundedHeight),
      EditorState.readOnly.of(true),
      EditorView.editable.of(false),
    ];

    if (language === "sql") {
      extensions.push(sql());
    }

    const state = EditorState.create({
      doc: content,
      extensions,
    });

    const view = new EditorView({
      state,
      parent: container,
    });
    viewRef.current = view;

    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, [content, isDark, language, theme, unboundedHeight]);

  useEffect(() => {
    if (copied && checkIconRef.current) {
      drawStrokeAnimate(checkIconRef.current);
    }
  }, [copied]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // 忽略剪贴板权限异常
    }
  };

  const lineCount = content ? content.split(/\r?\n/).length : 0;

  return (
    <div className="flex flex-col gap-2">
      <div
        className="flex items-center justify-between text-[11px]"
        style={{ color: "var(--prism-text-muted)" }}
      >
        <span className="font-mono-heading truncate">
          {fileName} · {lineCount} 行
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex cursor-pointer items-center gap-1 rounded-md border px-2 py-1 text-[11px] transition-colors duration-150 hover:opacity-90 focus-visible:outline-none focus-visible:ring-2"
          style={{
            borderColor: "var(--prism-border-default)",
            backgroundColor: "var(--prism-bg-pill)",
            color: "var(--prism-text-primary)",
          }}
        >
          {copied ? (
            <>
              <Check
                ref={checkIconRef}
                className="h-3.5 w-3.5"
                style={{ color: "var(--prism-st-done-hex)" }}
                aria-hidden="true"
              />
              <span>已复制</span>
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              <span>复制内容</span>
            </>
          )}
        </button>
      </div>
      <div ref={hostRef} />
    </div>
  );
}
