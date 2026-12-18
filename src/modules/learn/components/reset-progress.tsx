"use client";

import { RotateCcw } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { progress } from "@/modules/learn/lib/progress-store";
import { STR } from "@/modules/learn/strings";

/** Clears the course progress stored in this browser, after asking. */
export function ResetProgress() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(true)}>
        <RotateCcw aria-hidden /> {STR.resetProgress}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{STR.resetTitle}</DialogTitle>
            <DialogDescription>{STR.resetBody}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => {
                progress.reset();
                setOpen(false);
              }}
            >
              {STR.resetProgress}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
