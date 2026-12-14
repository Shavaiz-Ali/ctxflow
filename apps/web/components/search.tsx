"use client";

import {
  Command,
  CommandInput,
  CommandItem,
  CommandList,
} from "@ui-sdk/react/command";
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from "@ui-sdk/react/dialog";
import { Search, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { navigateArticleFragment } from "./reading-position";

type SearchResult = { title: string; href: string; text: string; page: string };
type SearchIndex = SearchResult[];

let cachedIndex: SearchIndex | undefined;

function rank(entries: SearchIndex, terms: string[]) {
  if (!terms.length)
    return entries.filter(({ href }) => !href.includes("#")).slice(0, 7);
  return entries
    .map((entry) => {
      const title = entry.title.toLowerCase();
      const page = entry.page.toLowerCase();
      const text = entry.text.toLowerCase();
      const weights = terms.map((term) =>
        title.includes(term)
          ? 8
          : page.includes(term)
            ? 4
            : text.includes(term)
              ? 1
              : 0,
      );
      return {
        entry,
        score: weights.every(Boolean)
          ? weights.reduce<number>((sum, value) => sum + value, 0)
          : 0,
      };
    })
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 12)
    .map(({ entry }) => entry);
}

function excerpt(text: string, terms: string[]) {
  const lower = text.toLowerCase();
  const positions = terms
    .map((term) => lower.indexOf(term))
    .filter((position) => position >= 0);
  const first = positions.length ? Math.min(...positions) : 0;
  const start = Math.max(0, first - 38);
  return `${start > 0 ? "…" : ""}${text.slice(start, start + 156)}${text.length > start + 156 ? "…" : ""}`;
}

function Highlight({ text, terms }: { text: string; terms: string[] }) {
  if (!terms.length) return text;
  const escaped = terms.map((term) =>
    term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
  );
  const parts = text.split(new RegExp(`(${escaped.join("|")})`, "gi"));
  let offset = 0;
  return parts.map((part, index) => {
    const start = offset;
    offset += part.length;
    return index % 2 ? <mark key={start}>{part}</mark> : part;
  });
}

export function DocsSearch() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(cachedIndex);
  const [failed, setFailed] = useState(false);
  const terms = [
    ...new Set(query.trim().toLowerCase().split(/\s+/).filter(Boolean)),
  ];
  const results = rank(index ?? [], terms);

  function toggle(next: boolean) {
    setOpen(next);
    setQuery("");
    if (!next || index) return;
    setFailed(false);
    fetch("/search-index.json")
      .then((response) => {
        if (!response.ok) throw new Error("Unable to load search index");
        return response.json() as Promise<SearchIndex>;
      })
      .then((entries) => {
        cachedIndex = entries;
        setIndex(entries);
      })
      .catch(() => setFailed(true));
  }

  return (
    <Dialog open={open} onOpenChange={toggle}>
      <DialogTrigger
        shortcut="mod+k"
        className="icon-button search-trigger"
        aria-label="Search documentation"
        title="Search documentation (Ctrl+K or ⌘K)"
      >
        <Search aria-hidden="true" size={19} />
      </DialogTrigger>
      <DialogBackdrop className="overlay" />
      <DialogContent
        className="search-dialog"
        initialFocus="#docs-search-input"
        onKeyDownCapture={(event) => {
          if (event.key === "Escape" && !event.nativeEvent.isComposing) {
            event.preventDefault();
            event.stopPropagation();
            toggle(false);
          }
        }}
      >
        <DialogTitle className="sr-only">Search documentation</DialogTitle>
        <Command
          filter={() => true}
          query={query}
          onQueryChange={setQuery}
          onAction={(href) => {
            toggle(false);
            const target = new URL(href, window.location.href);
            if (
              target.pathname === window.location.pathname &&
              target.search === window.location.search
            ) {
              navigateArticleFragment(target.hash);
            } else {
              router.push(href, { scroll: false });
            }
          }}
        >
          <div className="search-line">
            <Search aria-hidden="true" size={20} />
            <CommandInput
              id="docs-search-input"
              aria-label="Search documentation"
              placeholder="Search documentation…"
              autoComplete="off"
            />
            <DialogClose className="icon-button" aria-label="Close search">
              <X aria-hidden="true" size={19} />
            </DialogClose>
          </div>
          {!results.length && (
            <p className="search-note" role="status">
              {failed
                ? "Search is unavailable. Reopen the dialog to try again."
                : !index
                  ? "Loading documentation…"
                  : "No matching pages or sections."}
            </p>
          )}
          <CommandList
            className="search-results"
            aria-label="Documentation results"
          >
            {results.map(({ href, title, page, text }) => (
              <CommandItem key={href} value={href} label={title}>
                <strong>
                  <Highlight text={title} terms={terms} />
                </strong>
                <small>
                  {href.includes("#") ? (
                    <>
                      <Highlight text={page} terms={terms} />
                      {" · "}
                    </>
                  ) : null}
                  <Highlight text={excerpt(text, terms)} terms={terms} />
                </small>
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
