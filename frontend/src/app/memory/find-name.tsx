"use client";

import { useId, useMemo, useState } from "react";
import { Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { findable, findNames } from "@/lib/find-name";
import { nodeTypeLabel, type GraphView } from "@/lib/graph";
import { cn } from "@/lib/utils";

/** Finds a name and takes the map to it. Arrow keys and Enter, or a click. */
export function FindName({ view, onFind }: { view: GraphView; onFind: (id: string) => void }) {
  const list = useId();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const names = useMemo(() => findable(view.nodes), [view.nodes]);
  const found = useMemo(() => findNames(names, query), [names, query]);
  const asked = query.trim() !== "";
  const showing = open && found.length > 0;

  function take(id: string) {
    onFind(id);
    setQuery("");
    setOpen(false);
  }

  return (
    <div
      className="relative w-full sm:w-72"
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setOpen(false)}
    >
      <Input
        icon={<Search />}
        role="combobox"
        aria-label="Find a name on the map"
        aria-expanded={showing}
        aria-controls={list}
        aria-autocomplete="list"
        aria-activedescendant={showing ? `${list}-${at}` : undefined}
        autoComplete="off"
        placeholder="Find a name on the map"
        value={query}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          setQuery(e.target.value);
          setAt(0);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return; // Enter there ends a letter, not the search
          if (e.key === "Escape") {
            if (open && asked) e.preventDefault();
            if (!open) setQuery("");
            setOpen(false);
          } else if (found.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault();
            setAt(showing ? (at + (e.key === "ArrowDown" ? 1 : found.length - 1)) % found.length : 0);
            setOpen(true);
          } else if (showing && e.key === "Enter") {
            e.preventDefault();
            take(found[at].id);
          }
        }}
      />
      <ul
        id={list}
        role="listbox"
        aria-label="Names found"
        hidden={!showing}
        className="absolute inset-x-0 top-full z-20 mt-1 overflow-hidden rounded-(--radius-control) border border-border-strong bg-surface-raised py-1 shadow-card"
      >
        {found.map((n, i) => (
          <li
            key={n.id}
            id={`${list}-${i}`}
            role="option"
            aria-selected={i === at}
            onMouseDown={(e) => e.preventDefault()} // the field keeps the focus, so the list stays for the click
            onMouseMove={() => setAt(i)}
            onClick={() => take(n.id)}
            className={cn("cursor-pointer px-3 py-2", i === at && "bg-accent-subtle")}
          >
            <span className="block text-sm break-words text-foreground">{n.label}</span>
            <span className="block text-xs text-muted-foreground">
              {nodeTypeLabel(n.type)}{!!n.also?.length && `, also ${n.also.join(", ")}`}
            </span>
          </li>
        ))}
      </ul>
      <p role="status" className={cn("text-xs text-muted-foreground", open && asked && !found.length ? "mt-1" : "sr-only")}>
        {open && asked && (found.length
          ? `${found.length} found`
          : `No name like “${query.trim()}” ${view.truncated ? `among the ${view.nodes.length} drawn here` : "on the map"}.`)}
      </p>
    </div>
  );
}
