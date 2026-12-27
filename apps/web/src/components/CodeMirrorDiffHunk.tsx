'use client';

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { EditorState, type Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { Check, ChevronDown, ChevronRight, Copy, Code2 } from 'lucide-react';
import type { DiffHunk } from '@specgate/core/browser';
import {
  createDiffDecorationsExtension,
  resolveLanguageExtension,
  specGateEditorTheme,
  specGateSyntaxExtension,
} from '@/lib/codemirror-theme';
import { copyToClipboard, toHunkAnchorId } from '@/lib/utils';

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect;

// Matches `.cm-line` (21px) + `.cm-content` top/bottom padding (7px + 7px) in globals.css
const CM_LINE_HEIGHT_PX = 21;
const CM_VERTICAL_PADDING_PX = 14;

interface CodeMirrorDiffHunkProps {
  hunk: DiffHunk;
  cheatLineNumbers: Set<number>;
  defaultCollapsed?: boolean;
  forceExpandToken?: number;
  highlighted?: boolean;
  onSelectSymbol?: (symbol: string) => void;
}

export const CodeMirrorDiffHunk = React.memo(function CodeMirrorDiffHunk({
  hunk,
  cheatLineNumbers,
  defaultCollapsed = false,
  forceExpandToken = 0,
  highlighted = false,
  onSelectSymbol,
}: CodeMirrorDiffHunkProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (forceExpandToken > 0) {
      setCollapsed(false);
    }
  }, [forceExpandToken]);

  const docText = useMemo(
    () => hunk.lines.map((line) => line.content).join('\n'),
    [hunk.lines]
  );

  // Serialize cheat line set for stable effect dependency
  const cheatLinesKey = useMemo(
    () => Array.from(cheatLineNumbers).sort((a, b) => a - b).join(','),
    [cheatLineNumbers]
  );

  const reservedHeightPx =
    Math.max(1, hunk.lines.length) * CM_LINE_HEIGHT_PX + CM_VERTICAL_PADDING_PX;

  useIsomorphicLayoutEffect(() => {
    if (collapsed) {
      if (viewRef.current) {
        viewRef.current.destroy();
        viewRef.current = null;
      }
      return;
    }

    const host = hostRef.current;
    if (!host) return;

    const extensions: Extension[] = [
      EditorState.readOnly.of(true),
      EditorView.editable.of(false),
      specGateEditorTheme,
      specGateSyntaxExtension,
      ...createDiffDecorationsExtension(hunk.lines, cheatLineNumbers),
    ];

    const langExt = resolveLanguageExtension(hunk.language, hunk.filePath);
    if (langExt) {
      extensions.push(langExt);
    }

    const nextState = EditorState.create({
      doc: docText,
      extensions,
    });

    if (viewRef.current) {
      viewRef.current.setState(nextState);
    } else {
      viewRef.current = new EditorView({
        state: nextState,
        parent: host,
      });
    }
  }, [
    collapsed,
    docText,
    hunk.language,
    hunk.filePath,
    hunk.lines,
    cheatLinesKey,
    cheatLineNumbers,
  ]);

  useEffect(() => {
    return () => {
      if (viewRef.current) {
        viewRef.current.destroy();
        viewRef.current = null;
      }
    };
  }, []);

  const handleCopyHunk = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const diffFormatted = [
      hunk.header,
      ...hunk.lines.map((l) => {
        const prefix = l.type === 'add' ? '+' : l.type === 'del' ? '-' : ' ';
        return `${prefix}${l.content}`;
      }),
    ].join('\n');
    const ok = await copyToClipboard(diffFormatted);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    }
  };

  return (
    <div
      id={toHunkAnchorId(hunk.id)}
      className={`border-t border-white/[0.05] first:border-t-0 rounded-[6px] ${
        highlighted ? 'sg-jump-highlight' : ''
      }`}
    >
      <div
        role="button"
        tabIndex={0}
        onClick={() => setCollapsed((prev) => !prev)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setCollapsed((prev) => !prev);
          }
        }}
        className="flex items-center justify-between gap-3 px-3.5 py-2 bg-[#121217] hover:bg-[#181820] cursor-pointer select-none transition-colors duration-100"
      >
        <div className="flex items-center gap-2 min-w-0">
          {collapsed ? (
            <ChevronRight className="w-3.5 h-3.5 text-[#8E8E98] shrink-0" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5 text-[#8E8E98] shrink-0" />
          )}
          <span className="font-mono text-[11.5px] text-[#A1A1AA] truncate">
            {hunk.header}
          </span>
          {hunk.symbols.length > 0 && (
            <div className="hidden sm:flex items-center gap-1.5 min-w-0 overflow-hidden">
              {hunk.symbols.slice(0, 3).map((sym) => (
                <button
                  key={sym}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectSymbol?.(sym);
                  }}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[5px] bg-white/[0.05] hover:bg-white/[0.1] font-mono text-[11px] text-[#D4D4D8] truncate max-w-[180px] cursor-pointer"
                  title={`Jump to ${sym}`}
                >
                  <Code2 className="w-3 h-3 text-[#8E8E98] shrink-0" />
                  <span className="truncate">{sym}</span>
                </button>
              ))}
              {hunk.symbols.length > 3 && (
                <span className="font-mono text-[11px] text-[#7C7C86] tabular-nums">
                  +{hunk.symbols.length - 3}
                </span>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <span className="font-mono text-[11.5px] tabular-nums flex items-center gap-1.5">
            <span className="text-emerald-400">+{hunk.additions}</span>
            <span className="text-red-400">−{hunk.deletions}</span>
          </span>
          <button
            type="button"
            onClick={handleCopyHunk}
            aria-label="Copy diff hunk"
            title="Copy diff hunk"
            className="sg-press inline-flex items-center justify-center w-6 h-6 rounded-[5px] text-[#8E8E98] hover:text-[#F4F4F5] hover:bg-white/[0.07] cursor-pointer"
          >
            <span className="sg-icon-swap w-3.5 h-3.5">
              <Copy
                className="sg-icon-layer absolute w-3.5 h-3.5"
                data-visible={!copied}
              />
              <Check
                className="sg-icon-layer absolute w-3.5 h-3.5 text-emerald-400"
                data-visible={copied}
              />
            </span>
          </button>
        </div>
      </div>

      {!collapsed && (
        <div
          ref={hostRef}
          style={{ minHeight: `${reservedHeightPx}px` }}
          className="cm-specgate-host w-full overflow-x-auto bg-[#0B0B0E]"
          data-testid={`cm-hunk-${hunk.id}`}
        />
      )}
    </div>
  );
});
