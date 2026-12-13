/* 轻量零依赖安全 Markdown 渲染器（用于 AI 诊断报告，纯 React 节点渲染，无 XSS 风险） */
import React from "react";

function renderInline(text: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const tokenRe = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIdx) {
      nodes.push(text.slice(lastIdx, match.index));
    }
    const token = match[0];
    if (token.startsWith("**") && token.endsWith("**")) {
      nodes.push(
        <strong key={key++} style={{ fontWeight: 650, color: "var(--panel-fg)" }}>
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (token.startsWith("`") && token.endsWith("`")) {
      nodes.push(
        <code
          key={key++}
          style={{
            padding: "1px 5px",
            borderRadius: 5,
            fontSize: "0.9em",
            background: "rgba(127, 127, 127, 0.14)",
            fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
          }}
        >
          {token.slice(1, -1)}
        </code>,
      );
    }
    lastIdx = tokenRe.lastIndex;
  }

  if (lastIdx < text.length) {
    nodes.push(text.slice(lastIdx));
  }
  return nodes;
}

export function AiMarkdown({ content }: { content: string }) {
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  const blocks: React.ReactNode[] = [];
  let i = 0;
  let key = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith("```")) {
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push(
        <pre
          key={key++}
          style={{
            margin: "6px 0",
            padding: "8px 10px",
            borderRadius: 8,
            background: "#0f172a",
            color: "#e2e8f0",
            fontSize: 12,
            lineHeight: 1.55,
            overflowX: "auto",
            fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
          }}
        >
          <code>{codeLines.join("\n")}</code>
        </pre>,
      );
      continue;
    }

    // Heading (# .. ####)
    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const fontSize = level === 1 ? 15.5 : level === 2 ? 14.5 : 13.5;
      blocks.push(
        <div
          key={key++}
          style={{
            margin: blocks.length === 0 ? "0 0 6px" : "10px 0 4px",
            fontSize,
            fontWeight: 650,
            color: "var(--panel-fg)",
            lineHeight: 1.45,
          }}
        >
          {renderInline(headingMatch[2])}
        </div>,
      );
      i++;
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push(
        <div
          key={key++}
          style={{ height: 1, margin: "8px 0", background: "var(--panel-border, rgba(127, 127, 127, 0.2))" }}
        />,
      );
      i++;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith("> ")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith("> ")) {
        quoteLines.push(lines[i].trim().slice(2));
        i++;
      }
      blocks.push(
        <blockquote
          key={key++}
          style={{
            margin: "6px 0",
            padding: "4px 10px",
            borderLeft: "3px solid var(--accent, #3261e3)",
            color: "var(--panel-muted)",
            fontSize: 12.5,
            lineHeight: 1.6,
          }}
        >
          {quoteLines.map((ql, idx) => (
            <div key={idx}>{renderInline(ql)}</div>
          ))}
        </blockquote>,
      );
      continue;
    }

    // Unordered list
    if (/^[-*•]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*•]\s+/, ""));
        i++;
      }
      blocks.push(
        <ul key={key++} style={{ margin: "4px 0 6px", paddingLeft: 18, display: "flex", flexDirection: "column", gap: 3 }}>
          {items.map((it, idx) => (
            <li key={idx} style={{ lineHeight: 1.65 }}>
              {renderInline(it)}
            </li>
          ))}
        </ul>,
      );
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ""));
        i++;
      }
      blocks.push(
        <ol key={key++} style={{ margin: "4px 0 6px", paddingLeft: 20, display: "flex", flexDirection: "column", gap: 3 }}>
          {items.map((it, idx) => (
            <li key={idx} style={{ lineHeight: 1.65 }}>
              {renderInline(it)}
            </li>
          ))}
        </ol>,
      );
      continue;
    }

    // Paragraph (merge consecutive plain lines)
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !lines[i].trim().startsWith("```") &&
      !/^(#{1,4})\s+/.test(lines[i].trim()) &&
      !lines[i].trim().startsWith("> ") &&
      !/^[-*•]\s+/.test(lines[i].trim()) &&
      !/^\d+\.\s+/.test(lines[i].trim()) &&
      !/^(-{3,}|\*{3,}|_{3,})$/.test(lines[i].trim())
    ) {
      paraLines.push(lines[i].trim());
      i++;
    }
    blocks.push(
      <p key={key++} style={{ margin: "4px 0 6px", lineHeight: 1.68 }}>
        {paraLines.map((pl, idx) => (
          <React.Fragment key={idx}>
            {idx > 0 && <br />}
            {renderInline(pl)}
          </React.Fragment>
        ))}
      </p>,
    );
  }

  return <div style={{ fontSize: 13, color: "var(--panel-fg)" }}>{blocks}</div>;
}
