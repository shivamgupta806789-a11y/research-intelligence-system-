import type { ReactNode } from "react";

interface MarkdownTextProps {
  content: string;
  onCitationClick?: (sourceIndex: number) => void;
}

function renderInline(
  text: string,
  onCitationClick?: (sourceIndex: number) => void
): ReactNode[] {
  const tokenRegex = /(\*\*[^*]+\*\*|`[^`]+`|\[Source\s+\d+(?:,\s*Source\s+\d+)*\])/g;
  const parts: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith("**") && token.endsWith("**")) {
      parts.push(
        <strong key={match.index} className="font-semibold text-[#F5F5F5]">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith("`") && token.endsWith("`")) {
      parts.push(
        <code
          key={match.index}
          className="rounded border border-[#292929] bg-[#171717] px-1.5 py-0.5 font-mono text-[13px] text-[#F5F5F5]"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else {
      const firstNumMatch = token.match(/\d+/);
      const sourceIndex = firstNumMatch ? Number.parseInt(firstNumMatch[0], 10) : null;
      if (sourceIndex !== null && onCitationClick) {
        parts.push(
          <button
            key={match.index}
            type="button"
            onClick={() => onCitationClick(sourceIndex)}
            className="mx-0.5 inline-flex items-center rounded border border-[#292929] bg-[#171717] px-2 py-0.5 font-mono text-[12px] font-medium text-[#F5F5F5] hover:border-[#F5F5F5] hover:bg-[#242424] cursor-pointer"
          >
            {token}
          </button>
        );
      } else {
        parts.push(
          <span
            key={match.index}
            className="mx-0.5 inline-flex items-center rounded border border-[#292929] bg-[#171717] px-2 py-0.5 font-mono text-[12px] font-medium text-[#A1A1AA]"
          >
            {token}
          </span>
        );
      }
    }
    lastIndex = tokenRegex.lastIndex;
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }

  return parts;
}

export function MarkdownText({ content, onCitationClick }: MarkdownTextProps) {
  const blocks = content.trim().split(/\n\n+/);

  return (
    <div className="space-y-3.5 text-[15px] leading-[1.7] text-[#E4E4E7]">
      {blocks.map((block, blockIdx) => {
        const lines = block.split("\n").map((l) => l.trimEnd());
        const isBulletList = lines.every((l) => /^[-*]\s+/.test(l.trim()));
        const isNumberedList = lines.every((l) => /^\d+\.\s+/.test(l.trim()));

        if (isBulletList) {
          return (
            <ul key={blockIdx} className="list-disc space-y-2 pl-6 text-[#E4E4E7]">
              {lines.map((line, lineIdx) => (
                <li key={lineIdx}>
                  {renderInline(line.trim().replace(/^[-*]\s+/, ""), onCitationClick)}
                </li>
              ))}
            </ul>
          );
        }

        if (isNumberedList) {
          return (
            <ol key={blockIdx} className="list-decimal space-y-2 pl-6 text-[#E4E4E7]">
              {lines.map((line, lineIdx) => (
                <li key={lineIdx}>
                  {renderInline(line.trim().replace(/^\d+\.\s+/, ""), onCitationClick)}
                </li>
              ))}
            </ol>
          );
        }

        return (
          <div key={blockIdx} className="space-y-2">
            {lines.map((line, lineIdx) => {
              const headingMatch = line.trim().match(/^#{1,3}\s+(.+)$/);
              if (headingMatch) {
                return (
                  <p key={lineIdx} className="text-[16px] font-semibold text-[#F5F5F5]">
                    {renderInline(headingMatch[1], onCitationClick)}
                  </p>
                );
              }
              return <p key={lineIdx}>{renderInline(line, onCitationClick)}</p>;
            })}
          </div>
        );
      })}
    </div>
  );
}
