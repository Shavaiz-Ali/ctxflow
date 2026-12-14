import type { ReactNode } from "react";

export function ScrollRegion({
  label,
  className,
  children,
}: {
  label: string;
  className: string;
  children: ReactNode;
}) {
  return (
    <>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex lint/a11y/useSemanticElements: Keep overflow keyboard-scrollable without adding repeated landmarks or using a form element. */}
      <div role="group" aria-label={label} className={className} tabIndex={0}>
        {children}
      </div>
    </>
  );
}
