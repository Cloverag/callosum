"use client"; // `buttonVariants` can only be called in the browser bundle

import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { Memo } from "@/components/memo";
import { PageHeader } from "@/components/ui/page-header";

/** Nothing failed here, so there is nothing to try again. */
export default function NotFound() {
  return (
    <div className="page">
      <PageHeader title="That page does not exist" description="The link may be old, or part of it may be missing." />
      <Memo lines={[{ text: "I never forget a page, and I do not know this one." }]} bubble="left-full top-0 ml-2" className="mt-8" />
      <Link href="/dashboard" className={buttonVariants({ className: "mt-6" })}>Go to Today</Link>
    </div>
  );
}
