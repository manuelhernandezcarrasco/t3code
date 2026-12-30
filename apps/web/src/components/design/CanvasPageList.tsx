import type { CanvasPage, Design } from "@t3tools/contracts/design";
import type { ContextMenuItem, ContextMenuSource } from "@t3tools/contracts/ipc";
import { T, useGT } from "gt-react";
import { ChevronDownIcon, EllipsisIcon, PlusIcon } from "lucide-react";
import { useState } from "react";

import { contextMenuSourceOf, openContextMenuFromKeyboard } from "~/contextMenuSource";
import { cn } from "~/lib/utils";
import { readLocalApi } from "~/localApi";
import { textDirection } from "~/textDirection";

import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import type { CanvasPages } from "./useCanvasPages";

type PageAction = "rename" | "duplicate" | "up" | "down" | "delete";

interface CanvasPageListProps {
  readonly pages: ReadonlyArray<CanvasPage>;
  /** Of every page. */
  readonly designs: ReadonlyArray<Design>;
  readonly canEdit: boolean;
  readonly actions: CanvasPages;
}

export function CanvasPageList(props: CanvasPageListProps) {
  const gt = useGT();
  const { actions, canEdit, designs, pages } = props;
  const [renaming, setRenaming] = useState<string | null>(null);
  const openMenu = async (
    page: CanvasPage,
    at: { readonly x: number; readonly y: number },
    source: ContextMenuSource,
  ) => {
    const position = pages.findIndex(({ id }) => id === page.id);
    const items: ContextMenuItem<PageAction>[] = [
      { id: "rename", label: gt`Rename` },
      { id: "duplicate", label: gt`Duplicate` },
      ...(position > 0 ? [{ id: "up" as const, label: gt`Move up`, separatorBefore: true }] : []),
      ...(position < pages.length - 1
        ? [{ id: "down" as const, label: gt`Move down`, separatorBefore: position === 0 }]
        : []),
      ...(pages.length > 1
        ? [
            {
              id: "delete" as const,
              label: gt`Delete page`,
              destructive: true,
              separatorBefore: true,
            },
          ]
        : []),
    ];
    switch (await readLocalApi()?.contextMenu.show(items, at, source)) {
      case "rename":
        return setRenaming(page.id);
      case "duplicate":
        return actions.duplicate(page);
      case "up":
        return actions.move(page, position - 1);
      case "down":
        return actions.move(page, position + 1);
      case "delete":
        return actions.remove(page);
    }
  };
  const rename = (page: CanvasPage, name: string | null) => {
    setRenaming(null);
    const next = name?.trim() ?? "";
    if (next !== "" && next !== page.name) actions.rename(page, next);
  };
  return (
    <>
      <div className="flex shrink-0 items-center justify-between ps-2 pb-0.5">
        <h2 className="font-medium text-muted-foreground text-xs">
          <T context="pages of a design canvas">Pages</T>
        </h2>
        {canEdit ? (
          <Button
            aria-label={gt`New page`}
            size="icon-xs"
            variant="ghost-muted"
            onClick={() =>
              void actions.add().then((page) => {
                if (page !== null) setRenaming(page.id);
              })
            }
          >
            <PlusIcon />
          </Button>
        ) : null}
      </div>
      <ul className="flex min-h-0 flex-col gap-0.5 overflow-y-auto">
        {pages.map((page) => {
          const count = designs.filter(({ pageId }) => pageId === page.id).length;
          const shown = page.id === actions.shown?.id;
          return (
            <li key={page.id} className="group/page relative">
              {renaming === page.id ? (
                <Input
                  size="sm"
                  autoFocus
                  aria-label={gt`Page name`}
                  defaultValue={page.name}
                  maxLength={80}
                  onFocus={(event) => event.currentTarget.select()}
                  onBlur={(event) => rename(page, event.currentTarget.value)}
                  onKeyDown={(event) => {
                    event.stopPropagation();
                    if (event.key === "Enter") event.currentTarget.blur();
                    if (event.key === "Escape") rename(page, null);
                  }}
                />
              ) : (
                <button
                  type="button"
                  aria-current={shown ? "page" : undefined}
                  className={cn(
                    "flex h-7 w-full min-w-0 cursor-pointer items-center gap-2 rounded-lg px-2 text-start text-xs hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring",
                    shown && "bg-accent font-medium",
                  )}
                  onClick={() => actions.open(page.id)}
                  onDoubleClick={() => {
                    if (canEdit) setRenaming(page.id);
                  }}
                  onKeyDown={openContextMenuFromKeyboard}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    if (!canEdit) return;
                    void openMenu(
                      page,
                      { x: event.clientX, y: event.clientY },
                      contextMenuSourceOf(event),
                    );
                  }}
                >
                  <span className="min-w-0 flex-1 truncate" dir={textDirection(page.name)}>
                    {page.name}
                  </span>
                  {count === 0 ? null : (
                    <span
                      className={cn(
                        "text-muted-foreground tabular-nums",
                        canEdit &&
                          "group-focus-within/page:invisible group-hover/page:invisible pointer-coarse:me-6 pointer-coarse:visible!",
                      )}
                    >
                      {count}
                    </span>
                  )}
                </button>
              )}
              {canEdit && renaming !== page.id ? (
                <span className="absolute top-0.5 right-0.5 opacity-0 focus-within:opacity-100 group-hover/page:opacity-100 pointer-coarse:opacity-100">
                  <Button
                    aria-label={gt`Actions for ${{ title: page.name }}`}
                    aria-haspopup="menu"
                    size="icon-xs"
                    variant="ghost-muted"
                    onClick={(event) => {
                      const bounds = event.currentTarget.getBoundingClientRect();
                      void openMenu(
                        page,
                        { x: bounds.left, y: bounds.bottom },
                        contextMenuSourceOf(event),
                      );
                    }}
                  >
                    <EllipsisIcon />
                  </Button>
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>
    </>
  );
}

/** The same list behind a button, where there is no room to keep it open. */
export function CanvasPageMenu(props: CanvasPageListProps) {
  const gt = useGT();
  const { shown } = props.actions;
  if (shown === null) return null;
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button size="sm" variant="outline" aria-label={gt`Page: ${{ title: shown.name }}`} />
        }
      >
        <span className="max-w-40 truncate" dir={textDirection(shown.name)}>
          {shown.name}
        </span>
        <ChevronDownIcon />
      </PopoverTrigger>
      <PopoverPopup align="start">
        <div className="flex max-h-80 w-56 flex-col">
          <CanvasPageList {...props} />
        </div>
      </PopoverPopup>
    </Popover>
  );
}
