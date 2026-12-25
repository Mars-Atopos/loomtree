import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

interface MarkdownViewerProps {
  content: string;
  emptyText?: string;
}

const markdownComponents: Components = {
  table({ node: _node, children, ...props }) {
    return (
      <div
        className="loom-markdown-table-wrap"
        tabIndex={0}
        role="region"
        aria-label="表格内容，支持横向滚动"
      >
        <table {...props}>{children}</table>
      </div>
    );
  },
};

export function MarkdownViewer({
  content,
  emptyText = "当前文档为空",
}: MarkdownViewerProps) {
  if (!content.trim()) {
    return (
      <div
        className="flex h-36 items-center justify-center rounded-lg border border-dashed text-xs"
        style={{
          borderColor: "var(--prism-border-default)",
          color: "var(--prism-text-muted)",
        }}
      >
        {emptyText}
      </div>
    );
  }

  return (
    <div className="loom-markdown min-w-0 break-words">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
        {content}
      </ReactMarkdown>
    </div>
  );
}
