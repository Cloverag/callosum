"use client";

import { useState, type ComponentProps } from "react";
import Link from "next/link";

/**
 * A link into one record. Its frame and code load when a pointer, a finger or the keyboard reaches it, so
 * the click has only the data left to wait for. Loading every link in view would ask for far too much, but
 * give the first of a list `prefetch`: they all share its code.
 */
export function RecordLink(props: ComponentProps<typeof Link>) {
  const [near, setNear] = useState(false);
  const reach = () => setNear(true);
  return <Link {...props} prefetch={near || props.prefetch} onPointerEnter={reach} onTouchStart={reach} onFocus={reach} />;
}
