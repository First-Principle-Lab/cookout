import { FooterLink } from "../../design-system/layout.tsx";
import type { Identity } from "../../sdk/index.ts";
import type { Keymap } from "../../keymap/index.ts";
import { OwnName } from "./own-name.tsx";
import type { ReactNode } from "react";
import type { Route } from "../../paths/index.ts";
import { hrefOf } from "../../paths/index.ts";

const TEXT = { settings: "Settings" } as const;

interface SidebarSettingsProps {
  readonly identity: Identity;
  readonly keymap: Keymap;
  readonly route: Route;
  readonly onLogOut: () => void;
}

export function SidebarSettings(props: SidebarSettingsProps): ReactNode {
  const { route } = props;
  const handleLogOut = props.onLogOut;
  return (
    <>
      <OwnName identity={props.identity} keymap={props.keymap} onLogOut={handleLogOut} route={route} />
      <FooterLink active={route.name === "settings"} href={hrefOf({ name: "settings", section: null })}>
        {TEXT.settings}
      </FooterLink>
    </>
  );
}
