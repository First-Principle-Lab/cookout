import { useEffect, useMemo, useRef } from "react";
import type { Keymap } from "../../keymap/index.ts";
import type { MenuChoice } from "../../design-system/messages.tsx";
import type { RefObject } from "react";

const TEXT = { logOut: "Log out" } as const;

interface LoggingOut {
  readonly keymap: Keymap;
  readonly onLogOut: () => void;
}

interface LogOutChoice {
  readonly choices: readonly MenuChoice[];
  readonly own: RefObject<HTMLSpanElement | null>;
}

function useLogOutChoice({ keymap, onLogOut }: LoggingOut): LogOutChoice {
  const own = useRef<HTMLSpanElement>(null);
  useEffect(
    () =>
      keymap.bind({
        actions: {
          logOut: () => {
            onLogOut();
            return true;
          },
        },
        scope: "person",
        within: () => own.current,
      }),
    [keymap, onLogOut],
  );
  const choices = useMemo(
    (): readonly MenuChoice[] => [
      { href: null, icon: "log-out", keys: keymap.shortcutOf("logOut"), label: TEXT.logOut, onSelect: onLogOut },
    ],
    [keymap, onLogOut],
  );
  return { choices, own };
}

export { useLogOutChoice };
