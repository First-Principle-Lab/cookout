import type { Identity } from "../../sdk/index.ts";
import { IdentityLink } from "../../design-system/content.tsx";
import type { Keymap } from "../../keymap/index.ts";
import { PersonMenu } from "../../design-system/messages.tsx";
import type { ReactNode } from "react";
import type { Route } from "../../paths/index.ts";
import { hrefOf } from "../../paths/index.ts";
import { useListed } from "./use-author.ts";
import { useLogOutChoice } from "./use-log-out-choice.ts";
import { usePresence } from "./use-presence.ts";

interface OwnNameProps {
  readonly identity: Identity;
  readonly keymap: Keymap;
  readonly route: Route;
  readonly onLogOut: () => void;
}

export function OwnName(props: OwnNameProps): ReactNode {
  const { identity, keymap, onLogOut, route } = props;
  const listed = useListed(identity.name) ?? identity;
  const { choices, own } = useLogOutChoice({ keymap, onLogOut });
  const href = hrefOf({ identity: identity.name, name: "profile" });
  return (
    <span className="contents" ref={own}>
      <PersonMenu inline={false} moreChoices={choices} moreInTabOrder={false} name={identity.name} profileHref={href}>
        <IdentityLink
          active={route.name === "profile" && route.identity === identity.name}
          agent={identity.kind === "agent"}
          displayName={listed.displayName ?? null}
          href={href}
          name={identity.name}
          presence={usePresence(identity.name)}
        />
      </PersonMenu>
    </span>
  );
}
