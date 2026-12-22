"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Kbd } from "@/components/ui/kbd";
import { tr } from "@/lib/messages";

interface Shortcut {
  keys: string[][];
  description: string;
}

interface ShortcutGroup {
  title: string;
  items: Shortcut[];
}

const SHIFT = tr("map.shortcuts.keys.shift");
const CTRL = tr("map.shortcuts.keys.ctrl");
const CLICK = tr("map.shortcuts.keys.click");
const ENTER = tr("map.shortcuts.keys.enter");
const SPACE = tr("map.shortcuts.keys.space");

const GROUPS: ShortcutGroup[] = [
  {
    title: tr("map.shortcuts.map"),
    items: [
      { keys: [["←"], ["→"], ["↑"], ["↓"]], description: tr("map.shortcuts.pan") },
      { keys: [["+"], ["-"]], description: tr("map.shortcuts.zoom") },
      { keys: [[SHIFT, "←"], [SHIFT, "→"]], description: tr("map.shortcuts.rotate") },
      { keys: [[SHIFT, "↑"], [SHIFT, "↓"]], description: tr("map.shortcuts.tilt") },
      { keys: [["N"]], description: tr("map.shortcuts.next") },
      { keys: [[SHIFT, "N"]], description: tr("map.shortcuts.previous") },
      { keys: [[ENTER]], description: tr("map.shortcuts.select") },
      { keys: [[SHIFT, CLICK], [CTRL, CLICK]], description: tr("map.shortcuts.toggle") },
      { keys: [[tr("map.shortcuts.keys.esc")]], description: tr("map.shortcuts.clear") },
      { keys: [["F"]], description: tr("map.shortcuts.fit") },
      { keys: [["?"]], description: tr("map.shortcuts.help") },
    ],
  },
  {
    title: tr("map.shortcuts.tables"),
    items: [
      { keys: [["↑"], ["↓"]], description: tr("map.shortcuts.rows") },
      { keys: [[tr("map.shortcuts.keys.home")], [tr("map.shortcuts.keys.end")]], description: tr("map.shortcuts.firstLast") },
      { keys: [[ENTER], [SPACE]], description: tr("map.shortcuts.selectRow") },
    ],
  },
  {
    title: tr("map.shortcuts.playback"),
    items: [
      { keys: [[SPACE]], description: tr("map.shortcuts.playPause") },
      { keys: [["←"], ["→"]], description: tr("map.shortcuts.step") },
      { keys: [[SHIFT, "←"], [SHIFT, "→"]], description: tr("map.shortcuts.jump") },
    ],
  },
  {
    title: tr("map.shortcuts.everywhere"),
    items: [{ keys: [[CTRL, "K"]], description: tr("map.shortcuts.palette") }],
  },
];

export interface ShortcutsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Keyboard shortcut help, opened with `?` on the map or from the map controls. */
export function ShortcutsDialog({ open, onOpenChange }: ShortcutsDialogProps) {
  const t = useTranslations("map.shortcuts");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {GROUPS.map((group) => (
            <section key={group.title} aria-labelledby={`sc-${group.title.replace(/\W+/g, "-")}`}>
              <h3 id={`sc-${group.title.replace(/\W+/g, "-")}`} className="mb-1.5 text-sm font-medium text-fg">
                {group.title}
              </h3>
              <dl className="divide-y divide-border rounded border border-border text-sm">
                {group.items.map((item) => (
                  <div key={item.description} className="flex items-center justify-between gap-4 px-3 py-1.5">
                    <dt className="text-fg-muted">{item.description}</dt>
                    <dd className="flex shrink-0 flex-wrap items-center justify-end gap-1">
                      {item.keys.map((combo, i) => (
                        <React.Fragment key={combo.join("+")}>
                          {i > 0 ? <span className="text-2xs text-fg-muted">{t("or")}</span> : null}
                          <span className="inline-flex items-center gap-0.5">
                            {combo.map((k) => (
                              <Kbd key={k}>{k}</Kbd>
                            ))}
                          </span>
                        </React.Fragment>
                      ))}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
