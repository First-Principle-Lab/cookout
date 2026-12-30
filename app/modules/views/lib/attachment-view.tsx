import { AttachedFile } from "./attached-file.tsx";
import { AttachedImage } from "./attached-image.tsx";
import type { AttachmentViewProps } from "./attachment-view-props.ts";
import type { ReactNode } from "react";

export function AttachmentView({ at, attachment, linked }: AttachmentViewProps): ReactNode {
  if (attachment.image) {
    return <AttachedImage at={at} attachment={attachment} linked={linked} />;
  }
  return <AttachedFile attachment={attachment} linked={linked} />;
}
