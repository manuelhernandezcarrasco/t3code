import type { DesignNote } from "@t3tools/contracts/design";
import { DESIGN_NOTE_TEXT } from "@t3tools/shared/design";
import { useGT } from "gt-react";

import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";

/** Paper stays light in both themes, as the pages around it do. */
export const NOTE_PAPER: Record<DesignNote["color"], string> = {
  yellow: "bg-amber-200 text-amber-950",
  blue: "bg-sky-200 text-sky-950",
  green: "bg-emerald-200 text-emerald-950",
  pink: "bg-pink-200 text-pink-950",
  gray: "bg-neutral-200 text-neutral-950",
};

/** A sticky note: as tall as its words, which the user types right on it. */
export function DesignNoteView(props: {
  readonly note: DesignNote;
  readonly editing: boolean;
  readonly onHeight: (height: number) => void;
  readonly onText: (text: string) => void;
  /** The user is done typing and has not gone anywhere else. */
  readonly onLeave: () => void;
}) {
  const gt = useGT();
  const { note, editing, onHeight, onText } = props;
  const { size, line, padding } = DESIGN_NOTE_TEXT;
  const text = { padding, fontSize: size, lineHeight: `${line}px` };
  const grow = (field: HTMLTextAreaElement) => {
    field.style.height = "0";
    field.style.height = `${field.scrollHeight}px`;
  };
  return (
    <div className={cn("size-full", NOTE_PAPER[note.color])}>
      <div
        ref={(element) =>
          element === null
            ? undefined
            : observeResize(element, () => onHeight(element.offsetHeight))
        }
        className="min-h-40"
      >
        {editing ? (
          <textarea
            ref={(field) => {
              if (field === null || field.ownerDocument.activeElement === field) return;
              grow(field);
              field.focus({ preventScroll: true });
              field.setSelectionRange(field.value.length, field.value.length);
            }}
            aria-label={gt`Note`}
            defaultValue={note.text}
            maxLength={4000}
            placeholder={gt`Write a note…`}
            className="block min-h-40 w-full cursor-text resize-none overflow-hidden bg-transparent outline-none placeholder:text-current placeholder:opacity-50"
            style={text}
            onInput={(event) => grow(event.currentTarget)}
            onPointerDown={(event) => event.stopPropagation()}
            onBlur={(event) => onText(event.currentTarget.value)}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (event.nativeEvent.isComposing) return;
              const isDone = event.key === "Enter" && (event.metaKey || event.ctrlKey);
              if (event.key !== "Escape" && !isDone) return;
              event.currentTarget.blur();
              props.onLeave();
            }}
          />
        ) : (
          <p
            className={cn("whitespace-pre-wrap break-words", note.text === "" && "opacity-50")}
            style={text}
            dir={textDirection(note.text)}
          >
            {note.text === "" ? gt`Empty note` : note.text}
          </p>
        )}
      </div>
    </div>
  );
}
