import { designName } from "@t3tools/client-runtime/design-canvas";
import type { CanvasPage, Design } from "@t3tools/contracts/design";
import { T, useGT } from "gt-react";
import { FileIcon, FrameIcon, ImageIcon, LockIcon, StarIcon, StickyNoteIcon } from "lucide-react";
import type { RefObject } from "react";
import { useState } from "react";

import { cn, normalizeSearchText } from "~/lib/utils";
import { textDirection } from "~/textDirection";

import { Input } from "../ui/input";

const iconOf = ({ file, note }: Design) =>
  note !== null
    ? StickyNoteIcon
    : file === null
      ? FrameIcon
      : file.width === null
        ? FileIcon
        : ImageIcon;

/** Everything on the page, top one first, and what matches on every page while searching. */
export function DesignLayers(props: {
  readonly page: CanvasPage;
  readonly pages: ReadonlyArray<CanvasPage>;
  /** Of every page. */
  readonly designs: ReadonlyArray<Design>;
  readonly selection: ReadonlyArray<string>;
  readonly searchRef: RefObject<HTMLInputElement | null>;
  readonly onSelect: (design: Design, options: { readonly add: boolean }) => void;
  readonly onOpen: (design: Design) => void;
}) {
  const gt = useGT();
  const { designs, page, pages, searchRef, selection } = props;
  const [search, setSearch] = useState("");
  const query = normalizeSearchText(search);
  const shown =
    query === ""
      ? designs.filter(({ pageId }) => pageId === page.id)
      : designs.filter((design) =>
          normalizeSearchText(
            [design.title, design.group, design.note?.text, design.capturedFrom].join(" "),
          ).includes(query),
        );
  return (
    <section
      aria-label={gt`Designs`}
      className="surface-glass flex min-h-0 w-60 flex-col rounded-xl border p-1 shadow-lg"
    >
      <div className="shrink-0 p-1">
        <Input
          ref={searchRef}
          type="search"
          size="sm"
          value={search}
          aria-label={gt`Search every page`}
          placeholder={gt`Search every page`}
          onChange={(event) => setSearch(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") setSearch("");
            const [first] = shown;
            if (event.key === "Enter" && first !== undefined) props.onOpen(first);
          }}
        />
      </div>
      {shown.length === 0 ? (
        <p className="px-2 pb-2 text-muted-foreground text-xs">
          {query === "" ? <T>Nothing on this page yet</T> : <T>Nothing matches</T>}
        </p>
      ) : (
        <ul className="flex min-h-0 flex-col gap-0.5 overflow-y-auto">
          {shown
            .toSorted((a, b) => b.z - a.z)
            .map((design) => {
              const Icon = iconOf(design);
              const name = designName(design);
              const selected = selection.includes(design.id);
              return (
                <li key={design.id}>
                  <button
                    type="button"
                    aria-pressed={selected}
                    className={cn(
                      "flex h-7 w-full min-w-0 cursor-pointer items-center gap-2 rounded-lg px-2 text-start text-xs hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring",
                      selected && "bg-info/10 text-info-foreground",
                    )}
                    onClick={(event) => props.onSelect(design, { add: event.shiftKey })}
                    onDoubleClick={() => props.onOpen(design)}
                  >
                    <Icon className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate" dir={textDirection(name)}>
                      {name}
                    </span>
                    {query === "" || design.pageId === page.id ? null : (
                      <span className="max-w-20 shrink-0 truncate text-muted-foreground" dir="auto">
                        {pages.find(({ id }) => id === design.pageId)?.name}
                      </span>
                    )}
                    {design.starred ? (
                      <StarIcon
                        aria-label={gt`Starred`}
                        className="size-3 shrink-0 fill-warning text-warning"
                      />
                    ) : null}
                    {design.locked ? (
                      <LockIcon
                        aria-label={gt`Locked`}
                        className="size-3 shrink-0 text-muted-foreground"
                      />
                    ) : null}
                  </button>
                </li>
              );
            })}
        </ul>
      )}
    </section>
  );
}
