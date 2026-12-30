import { type ReactNode, type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { useAuth } from "@/contexts/auth-context";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { BackToSetup } from "@/components/fleet/setup-return";
import { sidebarDestinations } from "./sidebar-nav";
import { AppSidebar } from "./sidebar";
import { motion } from "framer-motion";

// Reads where focus belongs when the switcher closes, not when it opened.
type FocusTarget = () => HTMLElement | null;

function PageSwitcher({ open, setOpen, show, returnFocus }: {
  open: boolean;
  setOpen: (open: boolean) => void;
  show: (target: FocusTarget) => void;
  returnFocus: RefObject<FocusTarget | null>;
}) {
  const { user } = useAuth();
  const [, navigate] = useLocation();

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.repeat ||
          event.altKey || event.shiftKey || !(event.ctrlKey || event.metaKey) ||
          event.key.toLowerCase() !== "k") return;
      if (event.target instanceof Element && event.target.closest(
        'input, textarea, select, [contenteditable], [role="textbox"], [role="dialog"], [role="alertdialog"]'
      )) return;

      event.preventDefault();
      const focused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      show(() => focused);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [show]);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent aria-describedby={undefined} className="gap-0 overflow-hidden p-0"
        onCloseAutoFocus={event => {
          event.preventDefault();
          // Switching routes can unmount the original layout and its focus target.
          const target = returnFocus.current?.();
          const fallback = document.querySelector("main");
          (target?.isConnected && target !== document.body ? target : fallback)?.focus({ preventScroll: true });
        }}>
        <DialogTitle className="sr-only">Jump to page</DialogTitle>
        <Command loop label="Search pages" vimBindings={false}>
          <CommandInput placeholder="Search pages…" className="h-12 pr-10" />
          <CommandList className="max-h-[min(60vh,22rem)] p-1">
            <CommandEmpty>No matching pages.</CommandEmpty>
            {sidebarDestinations(user?.role === "admin",user).map(({ name, href, icon: Icon, aliases }) => (
              <CommandItem key={href} value={name} keywords={aliases} className="cursor-pointer gap-3 px-3 py-2.5"
                onSelect={() => {
                  setOpen(false);
                  navigate(href);
                }}>
                <Icon aria-hidden />{name}
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  );
}

export function AppLayout({ children }: { children: ReactNode }) {
  const [searching, setSearching] = useState(false);
  const returnFocus = useRef<FocusTarget | null>(null);
  // The menu button on a phone, the search button in the fixed sidebar.
  const opener = useRef<HTMLButtonElement>(null);
  const show = useCallback((target: FocusTarget) => {
    returnFocus.current = target;
    setSearching(true);
  }, []);

  return (
    <div className="flex min-h-screen bg-background text-foreground selection:bg-primary/40 selection:text-white">
      <AppSidebar opener={opener} onSearch={() => show(() => opener.current)} />
      <PageSwitcher open={searching} setOpen={setSearching} show={show} returnFocus={returnFocus} />
      <main tabIndex={-1} className="flex-1 md:ml-64 min-h-screen overflow-x-hidden">
        <motion.div 
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3 }}
          className="max-w-7xl mx-auto p-4 pt-16 md:pt-8 md:p-8"
        >
          <BackToSetup />
          {children}
        </motion.div>
      </main>
    </div>
  );
}
