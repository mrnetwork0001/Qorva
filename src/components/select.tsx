"use client";

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Search } from "lucide-react";
import { cx } from "./ui";

export interface SelectOption {
  value: string;
  label: string;
  /** Muted text on the right, e.g. "116 batches". */
  hint?: string;
  disabled?: boolean;
}

/**
 * Qorva's dropdown: a themed listbox instead of the browser's native menu. The list opens below
 * the trigger (above when there is no room), never over the browser chrome, filters once it has
 * more than 8 options, and works with the keyboard (arrows, Enter, Esc, Home, End).
 */
export function Select({
  value,
  onChange,
  options,
  placeholder = "Select…",
  disabled,
  searchable,
  size = "md",
  mono = true,
  className,
  id,
  "aria-label": ariaLabel,
}: {
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
  disabled?: boolean;
  searchable?: boolean;
  size?: "sm" | "md";
  mono?: boolean;
  className?: string;
  id?: string;
  "aria-label"?: string;
}) {
  const auto = useId();
  const listId = `${id ?? auto}-list`;
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [pos, setPos] = useState<{ left: number; width: number; top?: number; bottom?: number; maxH: number }>();
  const filterable = searchable ?? options.length > 8;

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? options.filter((o) => `${o.label} ${o.hint ?? ""}`.toLowerCase().includes(q)) : options;
  }, [options, query]);
  const selected = options.find((o) => o.value === value);

  const place = useCallback(() => {
    const r = trigger.current?.getBoundingClientRect();
    if (!r) return;
    // The visual viewport shrinks when a phone keyboard opens; window.innerHeight often does not.
    const vv = typeof window !== "undefined" ? window.visualViewport : null;
    const viewH = vv ? vv.height + vv.offsetTop : window.innerHeight;
    const width = Math.min(Math.max(r.width, 260), window.innerWidth - 16);
    const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
    const below = viewH - r.bottom - 12;
    const above = r.top - 12;
    if (below >= 240 || below >= above) setPos({ left, width, top: r.bottom + 6, maxH: Math.max(120, Math.min(360, below)) });
    else setPos({ left, width, bottom: window.innerHeight - r.top + 6, maxH: Math.max(120, Math.min(360, above)) });
  }, []);

  const openList = () => {
    if (disabled) return;
    place();
    setQuery("");
    setActive(Math.max(0, options.findIndex((o) => o.value === value)));
    setOpen(true);
  };
  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) trigger.current?.focus();
  };
  const choose = (o?: SelectOption) => {
    if (!o || o.disabled) return;
    onChange(o.value);
    close();
  };

  // Close on a tap outside. A resize or scroll only moves the list: on phones the keyboard resizes and
  // scrolls the page, and closing on that made the list (and keyboard) vanish the moment they appeared.
  // It closes only if its button has scrolled out of view.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!panel.current?.contains(t) && !trigger.current?.contains(t)) close(false);
    };
    const follow = (e?: Event) => {
      // visualViewport events have no element target; scrolling inside the list itself is ignored.
      if (e && e.target instanceof Node && panel.current?.contains(e.target)) return;
      const r = trigger.current?.getBoundingClientRect();
      if (!r || r.bottom < 0 || r.top > window.innerHeight) return close(false);
      place();
    };
    const vv = window.visualViewport;
    document.addEventListener("pointerdown", onDown);
    window.addEventListener("scroll", follow, true);
    window.addEventListener("resize", follow);
    vv?.addEventListener("resize", follow);
    vv?.addEventListener("scroll", follow);
    // A touch screen gets no automatic keyboard: tap "Filter…" to type. A mouse user can type at once.
    const touch = window.matchMedia?.("(pointer: coarse)").matches;
    if (filterable && !touch) setTimeout(() => search.current?.focus(), 0);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      window.removeEventListener("scroll", follow, true);
      window.removeEventListener("resize", follow);
      vv?.removeEventListener("resize", follow);
      vv?.removeEventListener("scroll", follow);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, filterable, place]);

  // Keep the active option in view.
  useEffect(() => {
    if (!open) return;
    panel.current?.querySelector(`[data-i="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  const onKey = (e: React.KeyboardEvent) => {
    if (!open) {
      if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) {
        e.preventDefault();
        openList();
      }
      return;
    }
    const step = (d: number) => {
      e.preventDefault();
      if (!shown.length) return;
      let i = active;
      for (let n = 0; n < shown.length; n++) {
        i = (i + d + shown.length) % shown.length;
        if (!shown[i].disabled) break;
      }
      setActive(i);
    };
    if (e.key === "ArrowDown") step(1);
    else if (e.key === "ArrowUp") step(-1);
    else if (e.key === "Home") (e.preventDefault(), setActive(0));
    else if (e.key === "End") (e.preventDefault(), setActive(Math.max(0, shown.length - 1)));
    else if (e.key === "Enter") (e.preventDefault(), choose(shown[active]));
    else if (e.key === "Escape") (e.preventDefault(), close());
    else if (e.key === "Tab") close(false);
  };

  return (
    <>
      <button
        ref={trigger}
        id={id}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => (open ? close() : openList())}
        onKeyDown={onKey}
        className={cx(
          "group flex w-full min-w-0 items-center gap-2 rounded-md border bg-paper text-left text-fg outline-none transition-colors disabled:cursor-not-allowed disabled:opacity-50",
          open ? "border-line-bold" : "border-line-strong hover:border-line-bold focus-visible:border-line-bold",
          size === "md" ? "h-10 px-3 text-[13px]" : "h-8 px-2.5 text-[12px]",
          className
        )}
      >
        <span className={cx("min-w-0 flex-1 truncate", mono && "font-mono", !selected && "text-fg-faint")}>{selected?.label ?? placeholder}</span>
        {selected?.hint && <span className="hidden shrink-0 font-mono text-[11px] text-fg-faint sm:inline">{selected.hint}</span>}
        <ChevronDown className={cx("h-3.5 w-3.5 shrink-0 text-fg-faint transition-transform", open && "rotate-180")} />
      </button>

      {open &&
        pos &&
        createPortal(
          <div
            ref={panel}
            className="fixed z-[80] flex flex-col overflow-hidden rounded-xl border border-line-strong bg-paper/95 shadow-elev-3 backdrop-blur-md"
            style={{ left: pos.left, width: pos.width, top: pos.top, bottom: pos.bottom, maxHeight: pos.maxH }}
            onKeyDown={onKey}
          >
            {filterable && (
              <div className="flex items-center gap-2 border-b border-line px-3">
                <Search className="h-3.5 w-3.5 shrink-0 text-fg-faint" />
                <input
                  ref={search}
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setActive(0);
                  }}
                  placeholder="Filter…"
                  aria-label="Filter options"
                  className="h-10 min-w-0 flex-1 bg-transparent font-mono text-[13px] text-fg outline-none placeholder:text-fg-faint"
                />
              </div>
            )}
            <ul id={listId} role="listbox" aria-activedescendant={shown[active] ? `${listId}-${active}` : undefined} className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-1">
              {shown.length === 0 && <li className="px-3 py-2.5 text-[12.5px] text-fg-faint">No match</li>}
              {shown.map((o, i) => {
                const on = o.value === value;
                return (
                  <li
                    key={o.value}
                    id={`${listId}-${i}`}
                    data-i={i}
                    role="option"
                    aria-selected={on}
                    aria-disabled={o.disabled}
                    onMouseEnter={() => setActive(i)}
                    onClick={() => choose(o)}
                    className={cx(
                      "mx-1 flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-[13px]",
                      i === active ? "bg-surface-muted text-fg" : "text-fg-muted",
                      o.disabled && "cursor-not-allowed opacity-40"
                    )}
                  >
                    <Check className={cx("h-3.5 w-3.5 shrink-0", on ? "text-fg" : "opacity-0")} />
                    <span className={cx("min-w-0 flex-1 truncate", mono && "font-mono")}>{o.label}</span>
                    {o.hint && <span className="shrink-0 font-mono text-[11px] text-fg-faint">{o.hint}</span>}
                  </li>
                );
              })}
            </ul>
          </div>,
          document.body
        )}
    </>
  );
}

/** "1 batch", "116 batches". */
export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
