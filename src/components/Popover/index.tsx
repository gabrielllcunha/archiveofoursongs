import * as RadixPopover from "@radix-ui/react-popover";
import styles from "./styles.module.scss";

interface PopoverProps {
  trigger: React.ReactNode;
  children: React.ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  align?: "start" | "center" | "end";
  side?: "top" | "right" | "bottom" | "left";
  sideOffset?: number;
  portal?: boolean;
  contentClassName?: string;
}

export function Popover({
  trigger,
  children,
  open,
  onOpenChange,
  align = "start",
  side = "top",
  sideOffset = 8,
  portal = true,
  contentClassName,
}: PopoverProps) {
  const content = (
    <RadixPopover.Content
      className={contentClassName ? `${styles.content} ${contentClassName}` : styles.content}
      align={align}
      side={side}
      sideOffset={sideOffset}
    >
      {children}
    </RadixPopover.Content>
  );

  return (
    <RadixPopover.Root open={open} onOpenChange={onOpenChange}>
      <RadixPopover.Trigger asChild>{trigger}</RadixPopover.Trigger>
      {portal ? <RadixPopover.Portal>{content}</RadixPopover.Portal> : content}
    </RadixPopover.Root>
  );
}

