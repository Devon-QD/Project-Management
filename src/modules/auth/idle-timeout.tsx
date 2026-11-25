"use client";

import { useEffect, useRef, useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DEFAULT_AUTH_POLICY,
  IDLE_WARNING_SECONDS,
} from "@/lib/auth/constants";
import { logoutAction, touchSessionAction } from "@/modules/auth/actions";

export function IdleTimeout() {
  const [open, setOpen] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(IDLE_WARNING_SECONDS);
  const [pending, startTransition] = useTransition();
  const lastActive = useRef(Date.now());
  const warned = useRef(false);

  useEffect(() => {
    const bump = () => {
      lastActive.current = Date.now();
      if (!warned.current) {
        void touchSessionAction();
      }
    };
    const events = ["mousemove", "keydown", "click", "scroll", "touchstart"] as const;
    events.forEach((e) => window.addEventListener(e, bump, { passive: true }));

    const idleMs = DEFAULT_AUTH_POLICY.idle_timeout_minutes * 60_000;
    const timer = window.setInterval(() => {
      const idleFor = Date.now() - lastActive.current;
      if (idleFor >= idleMs - IDLE_WARNING_SECONDS * 1000 && !warned.current) {
        warned.current = true;
        setOpen(true);
        setSecondsLeft(IDLE_WARNING_SECONDS);
      }
    }, 1000);

    return () => {
      events.forEach((e) => window.removeEventListener(e, bump));
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const t = window.setInterval(() => {
      setSecondsLeft((s) => {
        if (s <= 1) {
          window.clearInterval(t);
          startTransition(() => {
            void logoutAction();
          });
          return 0;
        }
        return s - 1;
      });
    }, 1000);
    return () => window.clearInterval(t);
  }, [open, startTransition]);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>Still there?</DialogTitle>
          <DialogDescription>
            You&apos;ll be signed out in {secondsLeft}s for inactivity.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            type="button"
            disabled={pending}
            onClick={() => {
              warned.current = false;
              lastActive.current = Date.now();
              setOpen(false);
              startTransition(async () => {
                await touchSessionAction();
              });
            }}
          >
            Stay signed in
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
