import { T, useGT } from "gt-react";
import { use } from "react";

import { isMacPlatform } from "~/lib/utils";

import { Button } from "../ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Kbd, KbdGroup } from "../ui/kbd";
import { ReplayDesignTourContext } from "./DesignTour";

/** Every key the canvas answers to. */
export function DesignShortcuts(props: {
  readonly open: boolean;
  readonly canEdit: boolean;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const replayTour = use(ReplayDesignTourContext);
  const mac = isMacPlatform(navigator.platform);
  const mod = mac ? "⌘" : "Ctrl";
  const alt = mac ? "⌥" : "Alt";
  const sections: ReadonlyArray<{
    readonly title: string;
    readonly edits?: boolean;
    readonly keys: ReadonlyArray<readonly [label: string, ...keys: ReadonlyArray<string>]>;
  }> = [
    {
      title: gt`Tools`,
      keys: [
        [gt`Select and move`, "V"],
        [gt`Pan`, "H"],
        [gt`Comment on an element`, "C"],
        [gt`Use the pages`, "P"],
        [gt`Preview the selection`, "⇧", "P"],
      ],
    },
    {
      title: gt`Look around`,
      keys: [
        [gt`Show everything`, "1"],
        [gt`Show the selection`, "2"],
        [gt`Actual size`, "0"],
        [gt`Next design`, "Tab"],
        [gt`Next canvas page`, "PgDn"],
        [gt`Find a design`, mod, "F"],
        [gt`Measure to another design`, alt],
      ],
    },
    {
      title: gt`Add`,
      edits: true,
      keys: [
        [gt`New design`, "N"],
        [gt`Images and files`, "I"],
        [gt`Note`, "S"],
      ],
    },
    {
      title: gt`Edit`,
      edits: true,
      keys: [
        [gt`Undo`, mod, "Z"],
        [gt`Redo`, mod, "⇧", "Z"],
        [gt`Copy`, mod, "C"],
        [gt`Cut`, mod, "X"],
        [gt`Paste on this or another page`, mod, "V"],
        [gt`Duplicate`, mod, "D"],
        [gt`Drag a copy`, alt, gt`drag`],
        [gt`Delete`, "⌫"],
        [gt`Rename, or type in an element`, "↵"],
      ],
    },
    {
      title: gt`Arrange`,
      edits: true,
      keys: [
        [gt`Move by 1 or 10`, "⇧", "→"],
        [gt`Move without snapping`, mod, gt`drag`],
        [gt`Move along one axis`, "⇧", gt`drag`],
        [gt`Bring to front`, "]"],
        [gt`Send to back`, "["],
        [gt`Group`, mod, "G"],
        [gt`Ungroup`, mod, "⇧", "G"],
        [gt`Lock or unlock`, mod, "⇧", "L"],
      ],
    },
  ];
  return (
    <Dialog open={props.open} onOpenChange={(open) => !open && props.onClose()}>
      <DialogPopup className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>
            <T>Canvas shortcuts</T>
          </DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="columns-1 gap-8 sm:columns-2">
            {sections
              .filter(({ edits }) => props.canEdit || edits !== true)
              .map(({ title, keys }) => (
                <section key={title} className="mb-5 break-inside-avoid">
                  <h3 className="mb-1.5 font-medium text-muted-foreground text-xs">{title}</h3>
                  <dl className="flex flex-col gap-1">
                    {keys.map(([label, ...pressed]) => (
                      <div key={label} className="flex items-center justify-between gap-4 text-sm">
                        <dt>{label}</dt>
                        <dd>
                          <KbdGroup>
                            {pressed.map((key) => (
                              <Kbd key={key}>{key}</Kbd>
                            ))}
                          </KbdGroup>
                        </dd>
                      </div>
                    ))}
                  </dl>
                </section>
              ))}
          </div>
        </DialogPanel>
        {replayTour === null ? null : (
          <DialogFooter variant="bare">
            <Button
              variant="outline"
              onClick={() => {
                props.onClose();
                replayTour();
              }}
            >
              <T>Take the tour again</T>
            </Button>
          </DialogFooter>
        )}
      </DialogPopup>
    </Dialog>
  );
}
