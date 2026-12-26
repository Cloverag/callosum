"use client"; // `buttonVariants` can only be called in the browser bundle

import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";

/** Nothing failed here, so there is nothing to try again. */
export default function NotFound() {
  return (
    <div className="page">
      <PageHeader title="That page does not exist" description="The link may be old, or part of it may be missing." />
      <Link href="/dashboard" className={buttonVariants({ className: "mt-6" })}>Go to Today</Link>
    </div>
  );
}
