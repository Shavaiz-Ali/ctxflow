"use client";

import { Check, Copy as CopyIcon } from "lucide-react";
import {
  type ComponentProps,
  isValidElement,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import { ScrollRegion } from "./scroll-region";

export function Copy({ value }: { value: string }) {
  const [status, setStatus] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setStatus("Copied");
    } catch {
      setStatus("Copy failed");
    }
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setStatus(""), 2400);
  }

  return (
    <div className="copy-control">
      <button
        type="button"
        className="icon-button copy-button"
        onClick={copy}
        title="Copy to clipboard"
        aria-label="Copy to clipboard"
      >
        {status === "Copied" ? (
          <Check aria-hidden="true" size={18} />
        ) : (
          <CopyIcon aria-hidden="true" size={18} />
        )}
      </button>
      <span className="copy-status" role="status">
        {status}
      </span>
    </div>
  );
}

type CodeProps = {
  children?: ReactNode;
  className?: string;
  "data-source"?: string;
  "data-file"?: string;
};

function textFrom(children: ReactNode): string {
  if (typeof children === "string" || typeof children === "number")
    return String(children);
  if (Array.isArray(children)) return children.map(textFrom).join("");
  if (isValidElement<CodeProps>(children))
    return textFrom(children.props.children);
  return "";
}

export function CodePanel({ children, ...props }: ComponentProps<"pre">) {
  const code = isValidElement<CodeProps>(children) ? children.props : {};
  const language = code.className?.match(/\blanguage-([\w-]+)/)?.[1];
  const value = code["data-source"] ?? textFrom(children).trimEnd();
  return (
    <div className="code-panel">
      <div className="code-bar">
        <span>{code["data-file"] ?? language ?? "Code"}</span>
        <Copy value={value} />
      </div>
      <ScrollRegion
        className="code-scroll"
        label={language ? `${language} code` : "Code example"}
      >
        <pre {...props}>{children}</pre>
      </ScrollRegion>
    </div>
  );
}
