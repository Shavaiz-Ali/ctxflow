"use client";

import {
  TabsList,
  TabsPanel,
  Tabs as TabsRoot,
  TabsTab,
} from "@ui-sdk/react/tabs";
import { Children, type ReactNode } from "react";

export function Tabs({
  labels: names,
  children,
}: {
  labels: string;
  children: ReactNode;
}) {
  const labels = names.split("|").map((name) => name.trim());
  const panels = Children.toArray(children).filter(
    (child) => typeof child !== "string" || child.trim(),
  );
  return (
    <TabsRoot defaultValue={labels[0]}>
      <TabsList className="tabs-list" aria-label="Example variants">
        {labels.map((label) => (
          <TabsTab key={label} value={label}>
            {label}
          </TabsTab>
        ))}
      </TabsList>
      {labels.map((label, index) => (
        <TabsPanel key={label} value={label}>
          {panels[index]}
        </TabsPanel>
      ))}
    </TabsRoot>
  );
}

export function Tab({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
