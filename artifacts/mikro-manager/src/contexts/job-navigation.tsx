import { createContext, useContext, useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";
import { Router, type RouterProps } from "wouter";
import { navigate, useLocationProperty } from "wouter/use-browser-location";
import type { JobBlueprint } from "@workspace/api-client-react";
import { useConfirm } from "@/components/confirm-dialog";
import { toast } from "@/hooks/use-toast";
import { useAuth } from "./auth-context";

type TemplateSettings = Omit<JobBlueprint, "inputs" | "settings">;
type Blocker = {
  pathname: string;
  search: string;
  leave: (proceed: () => void | Promise<void>, signingOut?: boolean) => void;
};
type JobNavigation = {
  blocker?: Blocker;
  handoff?: { userId: number; settings: TemplateSettings };
};
const NavigationContext = createContext<RefObject<JobNavigation> | null>(null);

// During Back/Forward the browser has already changed location. Keep the router
// on the mounted editor until the original history entry has been restored.
function useGuardedLocation(): [string, typeof navigate] {
  const navigation = useContext(NavigationContext);
  return [useLocationProperty(() => navigation?.current.blocker?.pathname ?? location.pathname), navigate];
}
function useGuardedSearch() {
  const navigation = useContext(NavigationContext);
  return useLocationProperty(() => navigation?.current.blocker?.search ?? location.search);
}

function browserIndex() {
  return (window as Window & { navigation?: { currentEntry?: { index: number } } }).navigation?.currentEntry
    ?.index;
}
function position() {
  return browserIndex() ?? (Number.isSafeInteger(history.state?.sshPosition) ? history.state.sshPosition : 0);
}

export function JobNavigationRouter({ children }: { children: ReactNode }) {
  const navigation = useRef<JobNavigation>({});
  const { user } = useAuth();
  // Don't retain an interrupted template transfer across sessions or Back.
  useLayoutEffect(() => {
    function clear() {
      delete navigation.current.handoff;
    }
    clear();
    window.addEventListener("popstate", clear);
    return () => window.removeEventListener("popstate", clear);
  }, [user?.id, user?.accessRevision]);
  const aroundNav: NonNullable<RouterProps["aroundNav"]> = (go, to, options) => {
    const proceed = () => {
      // Older browsers have no Navigation API. Mark ordinary SPA entries with
      // a position, not a draft or a duplicate "Back button" history entry.
      if (browserIndex() !== undefined) return go(to, options);
      const sshPosition = position() + (options?.replace ? 0 : 1);
      go(to, { ...options, state: { ...options?.state, sshPosition } });
    };
    const blocker = navigation.current.blocker;
    if (!blocker) return proceed();
    if (new URL(to, location.href).href !== location.href) blocker.leave(proceed);
  };
  return (
    <NavigationContext.Provider value={navigation}>
      <Router
        base={import.meta.env.BASE_URL.replace(/\/$/, "")}
        hook={useGuardedLocation}
        searchHook={useGuardedSearch}
        aroundNav={aroundNav}
      >
        {children}
      </Router>
    </NavigationContext.Provider>
  );
}

export function useJobAwareSignOut() {
  const navigation = useContext(NavigationContext);
  const { logout } = useAuth();
  return () => {
    const guard = navigation?.current.blocker;
    if (guard)
      guard.leave(async () => {
        try {
          await logout();
        } catch {
          toast({ title: "Could not sign out. Your edits are still here.", variant: "destructive" });
        }
      }, true);
    else void logout();
  };
}

// One in-memory transfer to the template editor. Never write script text,
// file data or settings to a URL, history.state, sessionStorage or localStorage.
export function useTemplateHandoff() {
  const navigation = useContext(NavigationContext);
  const { user } = useAuth();
  const entry = navigation?.current.handoff;
  useLayoutEffect(() => {
    if (navigation) delete navigation.current.handoff;
  }, [navigation]);
  return entry && user?.id === entry.userId ? entry.settings : undefined;
}

const wording = {
  job: {
    saving: "Wait for this job submission to finish before leaving.",
    lost: "Your edits will be lost. Stay to keep working on this job.",
  },
  schedule: {
    saving: "Wait for this schedule to finish saving before leaving.",
    lost: "Your edits will be lost. Saved jobs and schedules stay as they are. Stay to keep working on this schedule.",
  },
};

export function useJobExit(dirty: boolean, submitting: boolean, subject: keyof typeof wording = "job") {
  const navigation = useContext(NavigationContext);
  const { user } = useAuth();
  const confirm = useConfirm();
  const mounted = useRef(false);
  const busy = useRef(submitting);
  const lastField = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    busy.current = submitting;
  }, [submitting]);
  useLayoutEffect(() => {
    mounted.current = true;
    function rememberFocus(event: FocusEvent) {
      if (event.target instanceof HTMLElement && event.target.closest("main"))
        lastField.current = event.target;
    }
    document.addEventListener("focusin", rememberFocus);
    return () => {
      mounted.current = false;
      document.removeEventListener("focusin", rememberFocus);
    };
  }, []);

  useLayoutEffect(() => {
    if (!dirty || !navigation) return;
    const entry = position();
    let returning = 0;
    let asking = false;
    const guard: Blocker = {
      pathname: location.pathname,
      search: location.search,
      async leave(proceed, signingOut = false) {
        if (asking || returning) return;
        if (busy.current) {
          toast({ title: wording[subject].saving });
          return;
        }
        asking = true;
        const discard = await confirm({
          title: signingOut ? `Discard ${subject} changes and sign out?` : `Discard unsaved ${subject} changes?`,
          description: wording[subject].lost,
          cancelLabel: "Stay",
          confirmLabel: signingOut ? "Discard and sign out" : "Discard",
          variant: "destructive",
          fallbackFocus: lastField.current,
        });
        if (discard && navigation.current.blocker === guard && !busy.current) {
          // Only replay the requested action. Sign-out can fail, so keep the
          // guard until the authenticated form actually unmounts in that case.
          if (!signingOut) delete navigation.current.blocker;
          try {
            await proceed();
          } finally {
            asking = false;
          }
        } else asking = false;
      },
    };
    navigation.current.blocker = guard;
    function unload(event: BeforeUnloadEvent) {
      if (navigation?.current.blocker !== guard) return;
      event.preventDefault();
      event.returnValue = true;
    }
    function traverse(event: Event) {
      if (navigation?.current.blocker !== guard) return;
      // Wouter announces direct history.pushState calls too. Unlike its
      // normal links they have no aroundNav call or fallback position.
      const delta = event.type === "pushState" ? 1 : position() - entry;
      if (returning && !delta && location.pathname === guard.pathname && location.search === guard.search) {
        const destination = returning;
        returning = 0;
        guard.leave(() => history.go(destination));
        return;
      }
      if (!delta && location.pathname === guard.pathname && location.search === guard.search) return;
      // A direct, unnumbered entry may precede the router's first navigation.
      returning = delta || -1;
      history.go(-returning);
    }
    window.addEventListener("beforeunload", unload);
    window.addEventListener("popstate", traverse);
    window.addEventListener("pushState", traverse);
    return () => {
      if (navigation.current.blocker === guard) delete navigation.current.blocker;
      window.removeEventListener("beforeunload", unload);
      window.removeEventListener("popstate", traverse);
      window.removeEventListener("pushState", traverse);
    };
  }, [dirty, confirm, navigation, subject]);

  // Called synchronously just before a successful redirect or an intentional
  // template handoff. A late response cannot redirect a different editor.
  return (handoff?: TemplateSettings) => {
    if (!mounted.current || !navigation || !user) return false;
    delete navigation.current.blocker;
    if (handoff) navigation.current.handoff = { userId: user.id, settings: handoff };
    return true;
  };
}
