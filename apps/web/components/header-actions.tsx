"use client";

import {
  Drawer,
  DrawerBackdrop,
  DrawerClose,
  DrawerContent,
  DrawerTitle,
  DrawerTrigger,
} from "@ui-sdk/react/drawer";
import {
  Menu,
  MenuContent,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from "@ui-sdk/react/menu";
import {
  Check,
  ChevronDown,
  Menu as MenuIcon,
  Monitor,
  Moon,
  Sun,
  X,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useState } from "react";
import { DocsSearch } from "./search";

const themes = [
  { value: "system", label: "System", Icon: Monitor },
  { value: "light", label: "Light", Icon: Sun },
  { value: "dark", label: "Dark", Icon: Moon },
];

function ThemeMenu() {
  const [theme, setTheme] = useState("system");
  const [open, setOpen] = useState(false);
  useEffect(() => {
    setTheme(document.documentElement.dataset.theme ?? "system");
  }, []);

  function select(value: string) {
    setTheme(value);
    setOpen(false);
    if (value === "system") delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = value;
    try {
      localStorage.setItem("ctxflow-theme", value);
    } catch {}
  }

  const TriggerIcon =
    themes.find(({ value }) => theme === value)?.Icon ?? Monitor;
  return (
    <Menu open={open} onOpenChange={setOpen}>
      <MenuTrigger
        className="icon-button theme-trigger"
        aria-label="Color theme"
        title="Color theme"
      >
        <TriggerIcon aria-hidden="true" size={18} />
      </MenuTrigger>
      <MenuContent
        align="end"
        sideOffset={8}
        className="popup"
        aria-label="Color theme"
      >
        <MenuRadioGroup value={theme} onValueChange={select}>
          {themes.map(({ value, label, Icon }) => (
            <MenuRadioItem key={value} value={value}>
              <Icon aria-hidden="true" size={16} />
              {label}
              {value === theme && (
                <Check className="theme-check" aria-hidden="true" size={16} />
              )}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuContent>
    </Menu>
  );
}

function VersionMenu({
  version,
  releases,
}: {
  version: string;
  releases: string;
}) {
  const router = useRouter();
  return (
    <Menu
      onAction={(value) => {
        if (value === "changelog") router.push("/docs/changelog");
        if (value === "releases") window.location.assign(releases);
      }}
    >
      <MenuTrigger
        className="version"
        aria-label={`Documentation version v${version}`}
      >
        v{version}
        <ChevronDown aria-hidden="true" size={13} />
      </MenuTrigger>
      <MenuContent
        className="popup"
        align="start"
        sideOffset={8}
        aria-label="Documentation version"
      >
        <MenuItem value="changelog">Version history</MenuItem>
        <MenuItem value="releases">GitHub releases</MenuItem>
      </MenuContent>
    </Menu>
  );
}

export function HeaderActions({
  navigation,
  version,
  releases,
}: {
  navigation: ReactNode;
  version: string;
  releases: string;
}) {
  return (
    <>
      <VersionMenu version={version} releases={releases} />
      <DocsSearch />
      {navigation}
      <ThemeMenu />
    </>
  );
}

export function NavigationDrawer({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <Drawer open={open} onOpenChange={setOpen} side="left">
      <DrawerTrigger
        className="icon-button drawer-trigger"
        aria-label="Open documentation navigation"
      >
        <MenuIcon aria-hidden="true" size={21} />
      </DrawerTrigger>
      <DrawerBackdrop className="overlay" />
      <DrawerContent
        className="drawer-panel"
        onClick={(event) => {
          if (
            event.target instanceof Element &&
            event.target.closest("a[href]") &&
            !event.metaKey &&
            !event.ctrlKey &&
            !event.shiftKey &&
            !event.altKey
          )
            setOpen(false);
        }}
      >
        <div className="drawer-title">
          <DrawerTitle>Documentation</DrawerTitle>
          <DrawerClose className="icon-button" aria-label="Close navigation">
            <X aria-hidden="true" size={20} />
          </DrawerClose>
        </div>
        {children}
      </DrawerContent>
    </Drawer>
  );
}
