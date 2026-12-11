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
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: The scroll region needs a keyboard focus stop. */}
      <section aria-label={label} className={className} tabIndex={0}>
        {children}
      </section>
    </>
  );
}
